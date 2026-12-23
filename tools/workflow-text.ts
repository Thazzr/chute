// Reads the files under .github as text, for the tests that check them.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const GITHUB = resolve(import.meta.dirname, '..', '.github');

/** A file under .github. A checkout with core.autocrlf has CRLF line endings; the tests expect LF. */
export const readYaml = (path: string) =>
  readFileSync(join(GITHUB, path), 'utf-8').replace(/\r\n/g, '\n');

/** The text of one job: from its "  name:" line to the next job or the end of the file. */
export const jobText = (yaml: string, job: string) => {
  const start = yaml.indexOf(`\n  ${job}:\n`);
  if (start < 0) return '';
  const rest = yaml.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};

/** The names of the jobs, in file order. */
export const jobNames = (yaml: string) =>
  [...yaml.slice(yaml.indexOf('\njobs:')).matchAll(/^ {2}([a-z][\w-]*):$/gm)].map(
    (match) => match[1] ?? '',
  );

/** The text of one step: from its "- name:" line to the next step. */
export const stepText = (yaml: string, step: string) => {
  const start = yaml.indexOf(`- name: ${step}\n`);
  if (start < 0) return '';
  const rest = yaml.slice(start);
  const next = rest.search(/\n *- name: /);
  return next < 0 ? rest : rest.slice(0, next + 1);
};

/** The `run: |` script of a step, de-indented. */
export const stepScript = (yaml: string, step: string) => {
  const text = stepText(yaml, step);
  const marker = 'run: |\n';
  const lines = text.slice(text.indexOf(marker) + marker.length).split('\n');
  const indent = (lines[0] ?? '').search(/\S/);
  const end = lines.findIndex((line) => line !== '' && line.search(/\S/) < indent);
  return (end < 0 ? lines : lines.slice(0, end)).map((line) => line.slice(indent)).join('\n');
};

/** Every line of a `run:` script that holds a ${{ }} expression, which a script must never do. */
export const expressionsInScripts = (yaml: string) => {
  const offenders: string[] = [];
  let inScript = false;
  let indent = 0;
  for (const line of yaml.split('\n')) {
    const current = line.length - line.trimStart().length;
    if (/^\s*(- )?run:/.test(line)) {
      inScript = true;
      indent = line.indexOf('run:');
    } else if (line.trim() !== '' && current <= indent) {
      inScript = false;
    }
    if (inScript && line.includes('${{')) offenders.push(line.trim());
  }
  return offenders;
};
