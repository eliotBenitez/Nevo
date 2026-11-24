//! CPU-time budget and RPC-wait accounting for QuickJS-NG sandbox execution.

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Instant;

pub(super) struct CpuBudget {
    origin: Instant,
    max_cpu_ns: u64,
    elapsed_ns: AtomicU64,
    slice_start_ns: AtomicU64,
    active_waits: AtomicUsize,
    in_js: AtomicBool,
    timed_out: AtomicBool,
    interrupt_ticks: AtomicU64,
}

impl CpuBudget {
    pub(super) fn new(max_cpu_ms: u64) -> Self {
        Self {
            origin: Instant::now(),
            max_cpu_ns: max_cpu_ms.saturating_mul(1_000_000),
            elapsed_ns: AtomicU64::new(0),
            slice_start_ns: AtomicU64::new(0),
            active_waits: AtomicUsize::new(0),
            in_js: AtomicBool::new(false),
            timed_out: AtomicBool::new(false),
            interrupt_ticks: AtomicU64::new(0),
        }
    }

    fn now_ns(&self) -> u64 {
        self.origin.elapsed().as_nanos().min(u64::MAX as u128) as u64
    }

    pub(super) fn start_js(&self) {
        if self.active_waits.load(Ordering::Acquire) == 0 {
            self.slice_start_ns.store(self.now_ns(), Ordering::Release);
            self.in_js.store(true, Ordering::Release);
        }
    }

    pub(super) fn stop_js(&self) {
        if self.in_js.swap(false, Ordering::AcqRel) {
            let start = self.slice_start_ns.load(Ordering::Acquire);
            let delta = self.now_ns().saturating_sub(start);
            self.elapsed_ns.fetch_add(delta, Ordering::AcqRel);
        }
    }

    fn enter_wait(&self) {
        if self.active_waits.fetch_add(1, Ordering::AcqRel) == 0 {
            self.stop_js();
        }
    }

    fn exit_wait(&self) {
        let prev = self.active_waits.fetch_sub(1, Ordering::AcqRel);
        if prev == 1 {
            self.slice_start_ns.store(self.now_ns(), Ordering::Release);
            self.in_js.store(true, Ordering::Release);
        }
    }

    pub(super) fn check_interrupt(&self) -> bool {
        let ticks = self.interrupt_ticks.fetch_add(1, Ordering::Relaxed) + 1;
        // Fallback opcode ceiling (~10k opcodes per tick) prevents unawaited
        // background RPCs from masking a tight `while (true)` loop.
        let max_ticks = self.max_cpu_ns.saturating_div(100_000).max(500);
        if ticks > max_ticks {
            self.timed_out.store(true, Ordering::Release);
            return true;
        }
        if !self.in_js.load(Ordering::Acquire) {
            return false;
        }
        let start = self.slice_start_ns.load(Ordering::Acquire);
        let current = self
            .elapsed_ns
            .load(Ordering::Acquire)
            .saturating_add(self.now_ns().saturating_sub(start));
        if current > self.max_cpu_ns {
            self.timed_out.store(true, Ordering::Release);
            return true;
        }
        false
    }

    pub(super) fn is_timed_out(&self) -> bool {
        self.timed_out.load(Ordering::Acquire)
            || self.elapsed_ns.load(Ordering::Acquire) > self.max_cpu_ns
    }
}

pub(super) struct WaitGuard {
    budget: Arc<CpuBudget>,
}

impl WaitGuard {
    pub(super) fn new(budget: Arc<CpuBudget>) -> Self {
        budget.enter_wait();
        Self { budget }
    }
}

impl Drop for WaitGuard {
    fn drop(&mut self) {
        self.budget.exit_wait();
    }
}
