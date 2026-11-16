import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorView } from 'prosemirror-view'
import { createNevoEditorState } from '../../../editor-core/state'
import { nevoBaseSchema } from '../../../editor-core/schema'
import type { BlockNode } from '../../../types/note'
import { createEditorUiHost } from './editorUiHost'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('createEditorUiHost', () => {
  afterEach(() => { document.body.replaceChildren() })

  it('mounts, updates, and destroys a select and reports changes', async () => {
    const host = createEditorUiHost()
    const target = document.createElement('div')
    document.body.append(target)
    const onChange = vi.fn()
    const options = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }]
    const widget = host.select(target, { value: 'a', options, minWidth: 0, ariaLabel: 'Pick', onChange })
    const trigger = target.querySelector<HTMLButtonElement>('.nv-select__trigger')!
    expect(trigger.getAttribute('aria-label')).toBe('Pick')
    expect(trigger.textContent).toContain('Alpha')

    widget.update({ value: 'b', options, minWidth: 0, ariaLabel: 'Pick', onChange })
    expect(target.querySelector('.nv-select__trigger')!.textContent).toContain('Beta')

    target.querySelector<HTMLButtonElement>('.nv-select__trigger')!.click()
    await tick()
    ;[...document.querySelectorAll<HTMLButtonElement>('.nv-select__option')].find((o) => o.textContent?.includes('Alpha'))!.click()
    expect(onChange).toHaveBeenCalledWith('a')

    widget.destroy()
    expect(target.querySelector('.nv-select__trigger')).toBeNull()
  })

  it('renders the three-dots trigger with the given class and maps icon names', async () => {
    const host = createEditorUiHost()
    const target = document.createElement('div')
    document.body.append(target)
    const action = vi.fn()
    const widget = host.popupMenu(target, {
      triggerClassName: 'my-trigger',
      placement: 'bottom-end',
      items: [{ label: 'Remove', icon: 'Trash2', danger: true, action }],
    })
    const trigger = target.querySelector<HTMLButtonElement>('button.my-trigger')!
    expect(trigger.querySelectorAll('circle')).toHaveLength(3)

    trigger.click()
    await tick()
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes('Remove'))!
    expect(item.querySelector('svg')).not.toBeNull()
    item.click()
    expect(action).toHaveBeenCalled()

    widget.destroy()
    expect(target.querySelector('button.my-trigger')).toBeNull()
  })

  it('mounts an icon and clears it on cleanup', () => {
    const host = createEditorUiHost()
    const target = document.createElement('span')
    const cleanup = host.icon(target, 'Play')
    expect(target.querySelector('svg')).not.toBeNull()
    cleanup()
    expect(target.querySelector('svg')).toBeNull()
  })

  it('renders a code block without a host and destroys it cleanly', () => {
    const setup = createNevoEditorState({
      schema: nevoBaseSchema,
      content: { type: 'doc', content: [{ type: 'code_block', content: [{ type: 'text', text: 'x' }] }] } as BlockNode,
      nodeViewOptions: {},
    })
    const mount = document.createElement('div')
    document.body.append(mount)
    const view = new EditorView(mount, { state: setup.state, nodeViews: setup.nodeViews })
    expect(mount.querySelector('.nv-code-block')).not.toBeNull()
    expect(mount.querySelector('.nv-select__trigger')).toBeNull()
    expect(() => view.destroy()).not.toThrow()
  })
})
