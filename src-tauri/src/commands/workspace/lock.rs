//! Cross-process ownership of the open workspace.
//!
//! `manifest_lock` and the other in-memory guards only serialize writers inside
//! this process. A second Nevo process (another instance, or a sibling app built
//! from this crate) opening the same folder would write `note.json`, the
//! manifest and SQLite concurrently. Opening a workspace therefore takes an
//! exclusive OS lock on `.nevo/lock`, held until another workspace is opened or
//! the process exits (the OS releases it even after a crash).
//!
//! The lock is advisory and only `open_workspace`/`create_workspace` take it.
//! Nothing reads the file: on Windows a locked file is unreadable to other
//! handles, which is why export/backup collect `.nevo` paths from allow-lists.

use std::fs::{File, OpenOptions, TryLockError};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::paths::workspace_error_context;

/// Error string the frontend recognizes (`isWorkspaceLockedError`).
pub const WORKSPACE_LOCKED_ERROR: &str = "workspace-locked";

const LOCK_FILE: &str = ".nevo/lock";

pub struct WorkspaceLock {
    root: PathBuf,
    // Dropping the handle releases the OS lock.
    _file: File,
}

/// The process-wide slot holding the lock of the active workspace.
pub(crate) struct LockSlot(Mutex<Option<WorkspaceLock>>);

impl LockSlot {
    pub(crate) const fn new() -> Self {
        Self(Mutex::new(None))
    }

    fn holds(&self, root: &Path) -> bool {
        self.0
            .lock()
            .map(|held| held.as_ref().is_some_and(|lock| lock.root == root))
            .unwrap_or(false)
    }

    fn replace(&self, lock: WorkspaceLock) {
        // A poisoned slot still holds a valid lock; keep using it.
        let mut held = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *held = Some(lock);
    }
}

static ACTIVE_LOCK: LockSlot = LockSlot::new();

/// Result of [`claim`]. Commit it once the workspace has been activated; a claim
/// dropped without commit releases its own lock and leaves the previously
/// active workspace locked, so a failed open never unlocks the one in use.
#[must_use]
pub enum WorkspaceClaim {
    /// This process already holds the lock (the same workspace is reopened).
    AlreadyHeld,
    /// Freshly acquired; becomes the active lock on commit.
    New(WorkspaceLock),
    /// The filesystem cannot lock (e.g. some network shares); opening proceeds
    /// unguarded rather than being blocked.
    Unlocked,
}

impl WorkspaceClaim {
    pub fn commit(self) {
        self.commit_into(&ACTIVE_LOCK);
    }

    fn commit_into(self, slot: &LockSlot) {
        if let WorkspaceClaim::New(lock) = self {
            slot.replace(lock);
        }
    }
}

/// Claims `root` for this process, or fails with [`WORKSPACE_LOCKED_ERROR`]
/// when another process holds it. Call before the first write to the workspace.
pub fn claim(root: &Path) -> Result<WorkspaceClaim, String> {
    claim_in(&ACTIVE_LOCK, root)
}

fn claim_in(slot: &LockSlot, root: &Path) -> Result<WorkspaceClaim, String> {
    let root = root
        .canonicalize()
        .map_err(|error| format!("Failed to resolve workspace path: {error}"))?;
    if slot.holds(&root) {
        return Ok(WorkspaceClaim::AlreadyHeld);
    }

    let lock_path = root.join(LOCK_FILE);
    let file = match OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&lock_path)
    {
        Ok(file) => file,
        Err(error) => return Ok(unlocked(&root, &error.to_string())),
    };

    match file.try_lock() {
        Ok(()) => Ok(WorkspaceClaim::New(WorkspaceLock { root, _file: file })),
        Err(TryLockError::WouldBlock) => Err(WORKSPACE_LOCKED_ERROR.to_string()),
        Err(TryLockError::Error(error)) => Ok(unlocked(&root, &error.to_string())),
    }
}

fn unlocked(root: &Path, message: &str) -> WorkspaceClaim {
    let _ = crate::logging::logger().warn(
        "tauri.workspace",
        "workspace_lock",
        "Workspace lock unavailable on this filesystem; opening without it",
        true,
        workspace_error_context(&root.to_string_lossy(), "io", message.to_string()),
    );
    WorkspaceClaim::Unlocked
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempWorkspace(PathBuf);

    impl TempWorkspace {
        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempWorkspace {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn workspace() -> TempWorkspace {
        let dir = std::env::temp_dir().join(format!("nevo-lock-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join(".nevo")).unwrap();
        TempWorkspace(dir)
    }

    fn hold_from_other_handle(root: &Path) -> File {
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join(LOCK_FILE))
            .unwrap();
        file.try_lock().unwrap();
        file
    }

    #[test]
    fn refuses_a_workspace_locked_elsewhere() {
        let ws = workspace();
        let _other = hold_from_other_handle(ws.path());
        let slot = LockSlot::new();
        assert_eq!(
            claim_in(&slot, ws.path()).err().as_deref(),
            Some(WORKSPACE_LOCKED_ERROR)
        );
    }

    #[test]
    fn reclaiming_the_held_workspace_succeeds() {
        let ws = workspace();
        let slot = LockSlot::new();
        claim_in(&slot, ws.path()).unwrap().commit_into(&slot);
        assert!(matches!(
            claim_in(&slot, ws.path()).unwrap(),
            WorkspaceClaim::AlreadyHeld
        ));
    }

    #[test]
    fn uncommitted_claim_releases_itself_and_keeps_the_active_lock() {
        let (a, b) = (workspace(), workspace());
        let slot = LockSlot::new();
        claim_in(&slot, a.path()).unwrap().commit_into(&slot);

        drop(claim_in(&slot, b.path()).unwrap());

        // B is free again, A is still held by this process.
        drop(hold_from_other_handle(b.path()));
        assert!(OpenOptions::new()
            .write(true)
            .open(a.path().join(LOCK_FILE))
            .unwrap()
            .try_lock()
            .is_err());
    }

    #[test]
    fn committing_another_workspace_releases_the_previous_one() {
        let (a, b) = (workspace(), workspace());
        let slot = LockSlot::new();
        claim_in(&slot, a.path()).unwrap().commit_into(&slot);
        claim_in(&slot, b.path()).unwrap().commit_into(&slot);

        drop(hold_from_other_handle(a.path()));
        assert!(OpenOptions::new()
            .write(true)
            .open(b.path().join(LOCK_FILE))
            .unwrap()
            .try_lock()
            .is_err());
    }
}
