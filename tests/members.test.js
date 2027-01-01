// A second member of the same name silently replaces the first one. There is no
// linter here, so this reads the classes as they are written: members are the
// lines indented by two spaces.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const FRONTEND = new URL('../custom_components/bright_side/frontend/', import.meta.url);
const CLASS = /^(?:export )?(?:default )?class (\w+)[^\n]*\{\n([\s\S]*?)^\}/gm;
// A name followed by what starts a method or a field. `get` and `set` of one
// name are a pair, so they are part of it.
const MEMBER = /^ {2}((?:static )?(?:get |set )?)(?:async )?\*?(#?\w+)\s*(?:\(|=|;)/gm;

function twice(source) {
  return [...source.matchAll(CLASS)].flatMap(([, name, body]) => {
    const members = [...body.matchAll(MEMBER)].map(([, kind, member]) => kind + member);
    return members.filter((member, i) => members.indexOf(member) !== i).map((member) => `${name}.${member}`);
  });
}

it('finds a member that is there twice, and leaves pairs alone', () => {
  const source = 'export class A extends B {\n  x = 1;\n  get y() {}\n  set y(v) {}\n  z(a) {\n    z();\n  }\n  async z() {}\n}\n';
  expect(twice(source)).toEqual(['A.z']);
});

it('has no class with two members of one name', () => {
  const files = readdirSync(FRONTEND).filter((file) => file.endsWith('.js'));
  expect(files.flatMap((file) => twice(readFileSync(new URL(file, FRONTEND), 'utf8')))).toEqual([]);
});
