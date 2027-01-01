// As much of a browser as the tests in Node need: elements that hold what was
// put into them. Nothing is laid out and no CSS is understood; how it looks is
// checked in a real browser.

export class FakeElement extends EventTarget {
  children = [];
  dataset = {};
  attributes = {};
  style = {};
  textContent = '';
  className = '';
  hidden = false;

  constructor(name) {
    super();
    this.localName = name;
    const names = new Set();
    this.classList = {
      add: (c) => names.add(c),
      remove: (c) => names.delete(c),
      contains: (c) => names.has(c),
      toggle: (c, on = !names.has(c)) => (on ? names.add(c) : names.delete(c)),
    };
  }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) {
    this.children = children;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getRootNode() {
    return { activeElement: null };
  }

  querySelector() {
    return null;
  }

  focus() {}

  scrollIntoView() {}

  click() {
    this.dispatchEvent(new Event('click'));
  }

  get childElementCount() {
    return this.children.length;
  }

  get firstChild() {
    return this.children[0];
  }

  /** Every text in it, one after the other. */
  get said() {
    return [this.textContent, ...this.children.map((c) => c.said ?? c)].filter(Boolean).join(' ');
  }

  /** All elements in it with a text. */
  find(text) {
    return [this, ...this.children.flatMap((c) => c.find?.(text) ?? [])].filter((e) => e.textContent === text);
  }
}

/** Put it where the modules look for it; `vi.unstubAllGlobals()` takes it away. */
export function fakeDom(vi) {
  const window = new EventTarget();
  vi.stubGlobal('window', window);
  vi.stubGlobal('Node', FakeElement);
  vi.stubGlobal('document', {
    createElement: (name) => new FakeElement(name),
    createElementNS: (_, name) => new FakeElement(name),
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  return window;
}
