import { describe, expect, it, afterEach, vi } from 'vitest'
import { h, render } from 'vue'
import DatabaseBlock from './DatabaseBlock.vue'
import { createDefaultDatabaseData, type DatabaseBlockData, type DbRecord } from '../../../../types/database-block'
import { MemoryDatabaseRepository, type DatabaseOperation } from '../../../../features/database/databaseRepository'

// Mirrors exactly how packages/editor/src/node-views/database.ts mounts the component:
// via render(h(...)) with NO Vue app context (no i18n/pinia plugins available).
function mount(
  data: DatabaseBlockData,
  onChange: (next: DatabaseBlockData) => void,
  onRequestDelete = () => {},
  repository = new MemoryDatabaseRepository(),
) {
  const container = document.createElement('div')
  render(
    h(DatabaseBlock, {
      data,
      repository,
      t: (key: string) => key,
      onChange,
      onRequestDelete,
    }),
    container,
  )
  return { container, unmount: () => render(null, container) }
}

describe('DatabaseBlock (context-free mount)', () => {
  const mounted: Array<() => void> = []
  afterEach(() => {
    mounted.splice(0).forEach(fn => fn())
  })

  it('renders the default table view without a Vue app context', () => {
    const { container, unmount } = mount(createDefaultDatabaseData(), () => {})
    mounted.push(unmount)
    // The component root renders (node view sets .nv-database-block on its own wrapper).
    expect(container.firstElementChild).toBeTruthy()
    expect((container.textContent ?? '').length).toBeGreaterThan(0)
    // A table view renders at least one editable input (title + cells).
    expect(container.querySelector('input')).toBeTruthy()
  })

  it('propagates edits through onChange as a fresh cloned snapshot', async () => {
    const data = createDefaultDatabaseData()
    let received: DatabaseBlockData | null = null
    const { container, unmount } = mount(data, (next) => { received = next })
    mounted.push(unmount)

    const titleInput = container.querySelector('input') as HTMLInputElement | null
    expect(titleInput).toBeTruthy()

    // Editing the title input should schedule a commit that emits a new snapshot.
    titleInput!.value = 'My database'
    titleInput!.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 300))

    expect(received).not.toBeNull()
    // Emitted snapshot must be a distinct object (no shared-attr mutation).
    expect(received).not.toBe(data)
    expect((received as unknown as DatabaseBlockData).title).toBe('My database')
  })

  it('updates a number cell before its background persistence resolves', async () => {
    class DelayedWriteRepository extends MemoryDatabaseRepository {
      override applyOperations(_databaseId: string, _operations: DatabaseOperation[]): Promise<number> {
        return new Promise(() => {})
      }
    }

    const data = createDefaultDatabaseData()
    if (data.version !== 2) throw new Error('Expected v2 database data')
    const numberField = { id: 'number', name: 'Number', type: 'number' as const }
    data.fields.push(numberField)
    data.rowCount = 1
    const repository = new DelayedWriteRepository()
    await repository.importRecords(data.databaseId, [{ id: 'r1', cells: { [numberField.id]: 2 } } satisfies DbRecord], 'replace')

    const { container, unmount } = mount(data, () => {}, () => {}, repository)
    mounted.push(unmount)
    await new Promise(resolve => setTimeout(resolve, 0))

    const increment = container.querySelector<HTMLButtonElement>('.nv-db-cell--number .nni-step:last-child')
    expect(increment).toBeTruthy()
    increment!.click()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(container.querySelector<HTMLInputElement>('.nv-db-cell--number .nni-input')?.value).toBe('3')
  })

  describe('timeline view', () => {
    async function timelineSetup() {
      const data = createDefaultDatabaseData()
      if (data.version !== 2) throw new Error('Expected v2 database data')
      const date = { id: 'when', name: 'When', type: 'date' as const }
      data.fields.push(date)
      data.rowCount = 3
      data.views = [{
        id: 'tl', name: '', type: 'timeline', filters: [], sorts: [],
        timeline: { startField: 'when', titleField: data.fields[0].id, order: 'asc', scale: 'month' },
      }]
      data.activeView = 'tl'
      const nameId = data.fields[0].id
      const ops: DatabaseOperation[][] = []
      class SpyRepository extends MemoryDatabaseRepository {
        override applyOperations(id: string, operations: DatabaseOperation[]): Promise<number> {
          ops.push(operations)
          return super.applyOperations(id, operations)
        }
      }
      const repository = new SpyRepository()
      await repository.importRecords(data.databaseId, [
        { id: 'r1', cells: { [nameId]: 'First', when: '2024-01-10' } },
        { id: 'r2', cells: { [nameId]: 'Second', when: '2024-02-10' } },
        { id: 'r3', cells: { [nameId]: 'Floating' } },
      ] satisfies DbRecord[], 'replace')
      const changes: DatabaseBlockData[] = []
      const { container, unmount } = mount(data, next => changes.push(next), () => {}, repository)
      mounted.push(unmount)
      await vi.waitFor(() => expect(container.querySelectorAll('[data-timeline-card]').length).toBe(2))
      return { container, ops, changes }
    }

    it('renders dated records and the undated count without replacing rowCount', async () => {
      const { container, changes } = await timelineSetup()
      expect(container.textContent).toContain('First')
      expect(container.textContent).toContain('database.timeline.undated')
      const title = container.querySelector('input') as HTMLInputElement
      title.value = 'x'
      title.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise(resolve => setTimeout(resolve, 300))
      expect(changes.at(-1)?.version === 2 && changes.at(-1)).toMatchObject({ rowCount: 3 })
    })

    it('commits a keyboard date shift as a date-only updateCell', async () => {
      const { container, ops } = await timelineSetup()
      const card = container.querySelector<HTMLElement>('[data-record-id="r1"]')!
      card.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(ops.length).toBeGreaterThan(0))
      expect(ops[0]).toEqual([{ type: 'updateCell', recordId: 'r1', fieldId: 'when', value: '2024-02-10' }])
    })

    it('keeps keyboard focus on the card after a date shift', async () => {
      const { container } = await timelineSetup()
      document.body.appendChild(container)
      const card = () => container.querySelector<HTMLElement>('[data-timeline-card][data-record-id="r1"]')!
      card().focus()
      card().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true }))
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(document.activeElement).toBe(card())
      container.remove()
    })
  })
})
