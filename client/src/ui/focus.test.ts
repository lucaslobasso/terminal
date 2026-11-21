import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { focusEl, move, pickNext, popScope, pushScope } from './focus'
import type { Box } from './focus'

function box(left: number, top: number, w = 100, h = 100): Box {
  return { left, top, right: left + w, bottom: top + h }
}

// 3x3 grid, 100x100 boxes with 20px gaps. Index = row * 3 + column.
const grid: Box[] = []
for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) grid.push(box(c * 120, r * 120))

describe('pickNext in a 3x3 grid', () => {
  it('moves one step in each direction from the centre', () => {
    expect(pickNext(grid[4], grid, 'right')).toBe(5)
    expect(pickNext(grid[4], grid, 'left')).toBe(3)
    expect(pickNext(grid[4], grid, 'up')).toBe(1)
    expect(pickNext(grid[4], grid, 'down')).toBe(7)
  })

  it('returns -1 at the edges', () => {
    expect(pickNext(grid[2], grid, 'right')).toBe(-1)
    expect(pickNext(grid[0], grid, 'left')).toBe(-1)
    expect(pickNext(grid[1], grid, 'up')).toBe(-1)
    expect(pickNext(grid[7], grid, 'down')).toBe(-1)
  })

  it('never jumps to another row sideways', () => {
    // Only boxes in other rows lie to the right.
    const others = [grid[3], grid[4], grid[5], grid[6]]
    expect(pickNext(grid[2], others, 'right')).toBe(-1)
    expect(pickNext(grid[0], others, 'left')).toBe(-1)
  })

  it('goes to the neighbour in the same row, not a diagonal one', () => {
    expect(pickNext(grid[2], grid, 'left')).toBe(1)
    expect(pickNext(grid[3], grid, 'right')).toBe(4)
  })

  it('does not select the box itself', () => {
    expect(pickNext(grid[4], [grid[4]], 'right')).toBe(-1)
  })

  it('returns -1 for no candidates', () => {
    expect(pickNext(grid[4], [], 'down')).toBe(-1)
  })
})

describe('pickNext vertical choices', () => {
  const nextRow = [box(0, 120), box(120, 120), box(240, 120)]

  it('from a short row picks the horizontally nearest box below', () => {
    expect(pickNext(box(260, 0), nextRow, 'down')).toBe(2)
    expect(pickNext(box(0, 0, 60, 100), nextRow, 'down')).toBe(0)
  })

  it('picks the closer of two boxes when between columns', () => {
    // Spans 170..270: overlaps the 2nd and 3rd columns, closer to the 2nd's left edge.
    expect(pickNext(box(170, 0), nextRow, 'down')).toBe(1)
  })

  it('the nearest row wins over a farther, better aligned box', () => {
    const boxes = [box(0, 300), box(60, 120)]
    expect(pickNext(box(0, 0), boxes, 'down')).toBe(1)
  })

  it('moves up to the nearest row above', () => {
    const boxes = [box(0, 0), box(0, 120)]
    expect(pickNext(box(0, 240), boxes, 'up')).toBe(1)
  })
})

// ---- the shell rail (transit-ui focus-shell through move()) ----------------------------------

// A tiny fake DOM: only what focus.ts and focus-shell.ts touch.
class FakeEl {
  attrs: { [k: string]: string }
  box: Box
  children: FakeEl[] = []
  parentElement: FakeEl | null = null
  constructor(attrs: { [k: string]: string }, box: Box) {
    this.attrs = attrs
    this.box = box
  }
  add(...kids: FakeEl[]): this {
    for (const k of kids) {
      k.parentElement = this
      this.children.push(k)
    }
    return this
  }
  hasAttribute(a: string): boolean { return Object.prototype.hasOwnProperty.call(this.attrs, a) }
  getAttribute(a: string): string | null { return this.hasAttribute(a) ? this.attrs[a] : null }
  get offsetWidth(): number { return this.box.right - this.box.left }
  get offsetHeight(): number { return this.box.bottom - this.box.top }
  get isConnected(): boolean { return true }
  getBoundingClientRect(): Box & { width: number; height: number } {
    return Object.assign({ width: this.offsetWidth, height: this.offsetHeight }, this.box)
  }
  contains(o: FakeEl | null): boolean {
    for (let n = o; n; n = n.parentElement) if (n === this) return true
    return false
  }
  private attrOf(sel: string): string {
    const m = /^\[([\w-]+)\]$/.exec(sel)
    if (!m) throw new Error('fake DOM supports [attr] only: ' + sel)
    return m[1]
  }
  querySelectorAll(sel: string): FakeEl[] {
    const a = this.attrOf(sel)
    const out: FakeEl[] = []
    const walk = (n: FakeEl) => n.children.forEach((c) => { if (c.hasAttribute(a)) out.push(c); walk(c) })
    walk(this)
    return out
  }
  querySelector(sel: string): FakeEl | null { return this.querySelectorAll(sel)[0] || null }
  closest(sel: string): FakeEl | null {
    const a = this.attrOf(sel)
    for (let n: FakeEl | null = this; n; n = n.parentElement) if (n.hasAttribute(a)) return n
    return null
  }
  focus(): void { (globalThis as unknown as { document: { activeElement: FakeEl } }).document.activeElement = this }
}

const card = (left: number, top: number) => new FakeEl({ 'data-f': '' }, box(left, top, 100, 150))

function shellPage() {
  const doc = new FakeEl({}, box(0, 0, 1920, 1080))
  const rail = new FakeEl({ 'data-f-shell': '', 'data-f-group': 'nav' }, box(0, 0, 120, 1080))
  const navHome = new FakeEl({ 'data-f': '' }, box(10, 100, 100, 90))
  const navSearch = new FakeEl({ 'data-f': '', 'aria-current': 'page' }, box(10, 200, 100, 90))
  const navSettings = new FakeEl({ 'data-f': '' }, box(10, 900, 100, 90))
  rail.add(navHome, navSearch, navSettings)
  const screen = new FakeEl({ 'data-f-base': '' }, box(120, 0, 1800, 1080))
  // Two rows of cards; the lower row is level with the Settings item.
  const row1 = [card(200, 120), card(320, 120), card(440, 120)]
  const row2 = [card(200, 880), card(320, 880)]
  screen.add(...row1, ...row2)
  const overlay = new FakeEl({}, box(1400, 300, 400, 400))
  const sheetItem = new FakeEl({ 'data-f': '' }, box(1420, 320, 360, 60))
  overlay.add(sheetItem)
  doc.add(rail, screen, overlay)
  const g = globalThis as unknown as { document: unknown }
  g.document = {
    activeElement: null,
    body: {},
    querySelectorAll: (s: string) => doc.querySelectorAll(s),
    querySelector: (s: string) => doc.querySelector(s),
  }
  return { rail, navHome, navSearch, navSettings, screen, row1, row2, overlay, sheetItem }
}

function active(): FakeEl {
  return (globalThis as unknown as { document: { activeElement: FakeEl } }).document.activeElement
}

describe('move with the shell rail', () => {
  const g = globalThis as unknown as { document?: unknown }
  const saved = g.document
  let page: ReturnType<typeof shellPage>
  beforeEach(() => {
    page = shellPage()
    pushScope(page.screen as unknown as HTMLElement)
  })
  afterEach(() => {
    popScope(page.overlay as unknown as HTMLElement)
    popScope(page.screen as unknown as HTMLElement)
    g.document = saved
  })

  it('Left from the first column enters the rail on the current tab', () => {
    focusEl(page.row2[0] as unknown as HTMLElement)
    // Settings is level with the card, but the rail is entered on its current item.
    expect(move('left')).toBe(true)
    expect(active()).toBe(page.navSearch)
  })

  it('Left inside a row still moves along the row', () => {
    focusEl(page.row1[2] as unknown as HTMLElement)
    move('left')
    expect(active()).toBe(page.row1[1])
  })

  it('Right from the rail returns to the card that had the focus', () => {
    focusEl(page.row1[2] as unknown as HTMLElement)
    move('left')
    move('left')
    move('left')
    expect(active()).toBe(page.navSearch)
    move('down')
    expect(active()).toBe(page.navSettings)
    expect(move('right')).toBe(true)
    expect(active()).toBe(page.row1[0])
  })

  it('Up and Down along the content never slide into the rail', () => {
    focusEl(page.row1[0] as unknown as HTMLElement)
    move('down')
    expect(active()).toBe(page.row2[0])
    expect(move('down')).toBe(false)
    expect(active()).toBe(page.row2[0])
  })

  it('a sheet (no data-f-base) keeps the rail out of reach', () => {
    pushScope(page.overlay as unknown as HTMLElement)
    focusEl(page.sheetItem as unknown as HTMLElement)
    expect(move('left')).toBe(false)
    expect(active()).toBe(page.sheetItem)
  })
})
