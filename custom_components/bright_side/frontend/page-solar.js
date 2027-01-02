// The tab Solar: what the panels delivered, what was learned about their shade,
// and what is expected of them. One of these views is open at a time; which one
// is in the address.

import { ForecastTab } from './page-forecast.js';
import { PanelsTab } from './page-panels.js';
import { choice } from './page-parts.js';
import { ShadeTab } from './page-shade.js';
import { html } from './picture.js';

// The first one has the address of the tab itself, the others a second part.
export const VIEWS = {
  yield: { Tab: PanelsTab, name: 'viewYield' },
  shade: { Tab: ShadeTab, name: 'viewShade' },
  forecast: { Tab: ForecastTab, name: 'viewForecast' },
};

export class SolarTab {
  views = new Map();
  name = null;
  // The bar of the periods of the open view, if it has one.
  periods;

  constructor(page) {
    this.page = page;
    const { words } = page;
    this.choice = choice({
      label: words('view'), options: Object.entries(VIEWS).map(([name, view]) => [name, words(view.name)]), run: (name) => this.choose(name),
    });
    this.inside = html('div');
    this.bar = html('div', { className: 'bar-above' }, this.choice.root);
    this.root = html('div', { className: 'stack' }, this.bar, this.inside);
  }

  get open() {
    return this.views.get(this.name);
  }

  choose(name) {
    const { page } = this;
    page.navigate(page.address('solar', page.plantId, name === 'yield' ? null : name));
  }

  update() {
    const name = this.page.area ?? 'yield';
    if (name !== this.name) {
      this.leave();
      this.name = name;
      if (!this.open) this.views.set(name, new VIEWS[name].Tab(this.page));
      this.inside.replaceChildren(this.open.root);
      // A view with periods has its bar on the same line. The switch stays where
      // it is, as it would lose the focus when taken out.
      if (this.periods !== this.open.bar) {
        this.periods?.remove();
        this.periods = this.open.bar;
        if (this.periods) this.bar.append(this.periods);
      }
      this.choice.show(name);
    }
    this.open.update();
  }

  /** Somebody goes to another tab or view. */
  leave() {
    this.open?.leave?.();
  }

  point(spot) {
    this.open?.point?.(spot);
  }
}
