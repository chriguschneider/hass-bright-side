// As much of a browser as the tests in Node need: elements that hold what was
// put into them. Nothing is laid out and no CSS is understood; how it looks is
// checked in a real browser.

export class FakeElement extends EventTarget {
  children = [];
  dataset = {};
  attributes = {};
  // Custom properties are kept, to be looked at.
  style = { values: {}, setProperty(name, value) { this.values[name] = value; } };
  textContent = '';
  className = '';
  hidden = false;

  constructor(name) {
    super();
    this.localName = name;
    this.isConnected = true;
    const names = new Set();
    this.classList = {
      add: (c) => names.add(c),
      remove: (c) => names.delete(c),
      contains: (c) => names.has(c),
      toggle: (c, on = !names.has(c)) => (on ? names.add(c) : names.delete(c)),
    };
  }

  append(...children) {
    this.children.push(...this.#mine(children));
  }

  prepend(...children) {
    this.children.unshift(...this.#mine(children));
  }

  replaceChildren(...children) {
    this.#blur(this.children);
    this.children = this.#mine(children);
  }

  #mine(children) {
    for (const child of children) if (child instanceof FakeElement) child.parentNode = this;
    return children;
  }

  contains(node) {
    return node === this || this.children.some((c) => c.contains?.(node));
  }

  /** As in a browser, what is taken out loses the focus, also when it is put back at once. */
  #blur(taken) {
    if (taken.some((c) => c.contains?.(FakeElement.focused))) FakeElement.focused = null;
  }

  remove() {
    this.#blur([this]);
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }

  closest() {
    return null;
  }

  /** Of a dialog: it is what was asked last. */
  showModal() {
    FakeElement.asked = this;
  }

  close() {
    this.dispatchEvent(new Event('close'));
  }

  /** Press the button with this text; its text is in a span of its own. */
  press(text) {
    this.find(text)[0].parentNode.click();
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  getRootNode() {
    return Object.assign(new FakeElement('root'), { activeElement: FakeElement.focused ?? null });
  }

  querySelector() {
    return null;
  }

  focus() {
    FakeElement.focused = this;
  }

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

  get lastChild() {
    return this.children.at(-1);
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
  FakeElement.asked = FakeElement.focused = null;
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
