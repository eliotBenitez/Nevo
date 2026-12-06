import { defineAsyncComponent, h, markRaw, render, type AppContext, type Component, type VNodeChild } from 'vue'
import type { EditorDatabaseBlockProps, EditorIconName, EditorMenuItem, EditorPdfPreviewProps, EditorPopupMenuProps, EditorQueryBlockProps, EditorSelectProps, EditorUiHost, MountedWidget, WidgetMount } from '@nevo/editor/node-views/uiHost'
import { createDatabaseRepository, type DatabaseRepository } from '../../../features/database/databaseRepository'
import * as icons from '../../../ui/icons'
import { mountIcon } from '../../../ui/icons/dom'
import NvPopupMenu from '../../../ui/primitives/NvPopupMenu.vue'
import NvSelect from '../../../ui/primitives/NvSelect.vue'
import type { NvMenuItemDef } from '../../../ui/primitives/menu-types'
import DatabaseBlock from './database/DatabaseBlock.vue'
import QueryBlock from './query/QueryBlock.vue'

const PdfViewerView = defineAsyncComponent(() => import('../../../features/pdf/PdfViewerView.vue'))

// A missing icon is a type error here.
const iconComponents: Record<EditorIconName, Component> = icons

function mountVue<P>(
  component: Component,
  toVueProps: (props: P) => Record<string, unknown>,
  toSlots?: (props: P) => Record<string, () => VNodeChild>,
  appContext?: AppContext | null,
): WidgetMount<P> {
  return (target, props) => {
    const draw = (next: P) => {
      const vnode = h(component, toVueProps(next), toSlots?.(next))
      if (appContext) {
        vnode.appContext = appContext
      }
      render(vnode, target)
    }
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

export interface CreateEditorUiHostOptions {
  databaseRepository?: DatabaseRepository
  appContext?: AppContext | null
  workspacePath?: string | null
  sourceNoteId?: string | null
  onOpenNote?: (noteId: string) => void
}

export function createEditorUiHost({
  databaseRepository,
  appContext,
  workspacePath,
  sourceNoteId,
  onOpenNote,
}: CreateEditorUiHostOptions = {}): EditorUiHost {
  return {
    icon: (target, name, size) => mountIcon(name, target, size),
    select: mountVue<EditorSelectProps>(NvSelect, ({ value, onChange, ...rest }) => ({
      ...rest,
      modelValue: value,
      'onUpdate:modelValue': onChange,
    }), undefined, appContext),
    popupMenu: mountVue<EditorPopupMenuProps>(
      NvPopupMenu,
      ({ items, placement }) => ({ items: toMenuItems(items), placement }),
      ({ triggerClassName }) => ({ trigger: () => triggerButton(triggerClassName) }),
      appContext,
    ),
    databaseBlock: mountVue<EditorDatabaseBlockProps>(DatabaseBlock, (props) => ({
      ...props,
      t: markRaw(props.t),
      repository: databaseRepository ?? createDatabaseRepository(null),
    }), undefined, appContext),
    queryBlock: mountVue<EditorQueryBlockProps>(
      QueryBlock,
      (props) => ({ ...props, t: markRaw(props.t) }),
      undefined,
      appContext,
    ),
    pdfPreview: mountVue<EditorPdfPreviewProps>(
      PdfViewerView,
      ({ src, filename }) => ({
        workspacePath: workspacePath ?? null,
        assetSrc: src,
        initialPage: 1,
        title: filename,
        sourceNoteId: sourceNoteId ?? null,
        embedded: true,
        onOpenNote,
      }),
      undefined,
      appContext,
    ),
  }
}
