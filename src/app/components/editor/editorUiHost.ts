import { h, markRaw, render, type Component, type VNodeChild } from 'vue'
import type { EditorDatabaseBlockProps, EditorIconName, EditorMenuItem, EditorPopupMenuProps, EditorQueryBlockProps, EditorSelectProps, EditorUiHost, MountedWidget, WidgetMount } from '../../../editor-core/node-views/uiHost'
import { createDatabaseRepository, type DatabaseRepository } from '../../../features/database/databaseRepository'
import * as icons from '../../../ui/icons'
import { mountIcon } from '../../../ui/icons/dom'
import NvPopupMenu from '../../../ui/primitives/NvPopupMenu.vue'
import NvSelect from '../../../ui/primitives/NvSelect.vue'
import type { NvMenuItemDef } from '../../../ui/primitives/menu-types'
import DatabaseBlock from './database/DatabaseBlock.vue'
import QueryBlock from './query/QueryBlock.vue'

// A missing icon is a type error here.
const iconComponents: Record<EditorIconName, Component> = icons

function mountVue<P>(
  component: Component,
  toVueProps: (props: P) => Record<string, unknown>,
  toSlots?: (props: P) => Record<string, () => VNodeChild>,
): WidgetMount<P> {
  return (target, props) => {
    const draw = (next: P) => render(h(component, toVueProps(next), toSlots?.(next)), target)
    draw(props)
    const widget: MountedWidget<P> = {
      update: draw,
      destroy: () => render(null, target),
    }
    return widget
  }
}

function toMenuItems(items: EditorMenuItem[]): NvMenuItemDef[] {
  return items.map(({ icon, items: children, ...rest }) => ({
    ...rest,
    ...(icon ? { icon: markRaw(iconComponents[icon]) } : {}),
    ...(children ? { items: toMenuItems(children) } : {}),
  }))
}

const triggerButton = (className: string) => h('button', { type: 'button', className }, [
  h('svg', {
    xmlns: 'http://www.w3.org/2000/svg',
    width: '16',
    height: '16',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }, [
    h('circle', { cx: '12', cy: '12', r: '1' }),
    h('circle', { cx: '12', cy: '5', r: '1' }),
    h('circle', { cx: '12', cy: '19', r: '1' }),
  ]),
])

export function createEditorUiHost({ databaseRepository }: { databaseRepository?: DatabaseRepository } = {}): EditorUiHost {
  return {
    icon: (target, name, size) => mountIcon(name, target, size),
    select: mountVue<EditorSelectProps>(NvSelect, ({ value, onChange, ...rest }) => ({
      ...rest,
      modelValue: value,
      'onUpdate:modelValue': onChange,
    })),
    popupMenu: mountVue<EditorPopupMenuProps>(
      NvPopupMenu,
      ({ items, placement }) => ({ items: toMenuItems(items), placement }),
      ({ triggerClassName }) => ({ trigger: () => triggerButton(triggerClassName) }),
    ),
    databaseBlock: mountVue<EditorDatabaseBlockProps>(DatabaseBlock, (props) => ({
      ...props,
      t: markRaw(props.t),
      repository: databaseRepository ?? createDatabaseRepository(null),
    })),
    queryBlock: mountVue<EditorQueryBlockProps>(QueryBlock, (props) => ({ ...props, t: markRaw(props.t) })),
  }
}
