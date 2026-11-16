/** Widget contract that lets editor-core node views use app UI without importing it. */
export interface MountedWidget<P> {
  update(props: P): void
  destroy(): void
}

export type WidgetMount<P> = (target: HTMLElement, props: P) => MountedWidget<P>

export type EditorIconName =
  | 'Bookmark'
  | 'ExternalLink'
  | 'Eye'
  | 'EyeOff'
  | 'FastForward'
  | 'FolderOpen'
  | 'Link'
  | 'Music'
  | 'Pause'
  | 'Pencil'
  | 'Play'
  | 'Plus'
  | 'Rewind'
  | 'Trash2'

export interface EditorMenuItem {
  type?: 'item' | 'separator' | 'label'
  label?: string
  icon?: EditorIconName
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  items?: EditorMenuItem[]
  action?: () => void
}

export interface EditorSelectOption {
  value: string
  label: string
}

export interface EditorSelectProps {
  value: string
  options: EditorSelectOption[]
  placeholder?: string
  minWidth?: number
  ariaLabel?: string
  disabled?: boolean
  onChange: (value: string) => void
}

export interface EditorPopupMenuProps {
  items: EditorMenuItem[]
  placement?: 'bottom-start' | 'bottom-end' | 'bottom' | 'top-start' | 'top-end' | 'auto'
  /** Class of the three-dots trigger button the host renders. */
  triggerClassName: string
}

export interface EditorUiHost {
  /** Mounts an icon into `target`; returns its cleanup. */
  icon(target: HTMLElement, name: EditorIconName, size?: number): () => void
  select: WidgetMount<EditorSelectProps>
  popupMenu: WidgetMount<EditorPopupMenuProps>
}
