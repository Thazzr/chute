// Finds the version tag a CI run has to publish, and whether its release is the "Latest" one. Writes
// both to $GITHUB_OUTPUT (`tag=…` and `latest=true|false`) and the tag to the console. It reads the tags of the remote, because the checkout of a CI run has none.
//
//   node scripts/release-tag.mjs --commit <sha>   the v* tag on this commit; no tag is fine: tag=
//   node scripts/release-tag.mjs --tag <name>     this tag, which must exist
//
// A normal version is the latest, a pre-release never is. A named tag may be an older one that was left
// behind, so it is the latest only when no normal version is higher.
//
// Exits 1 when more than one v* tag is on the commit, or when the named tag does not exist.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const REF = 'refs/tags/';
const PEELED = '^{}';

/**
 * The tags of `git ls-remote --tags`, each with the commit it points at. An annotated tag has two
 * lines: its tag object, then the commit under the same name with "^{}", which replaces the first.
 */
function readTags(listing) {
  const tags = new Map();
  for (const line of listing.split('\n').filter(Boolean)) {
    const [sha, ref] = line.split('\t');
    const name = ref.slice(REF.length);
    tags.set(name.endsWith(PEELED) ? name.slice(0, -PEELED.length) : name, sha);
  }
  return tags;
}

/** The three numbers of a normal version tag; undefined for a pre-release and any other tag. */
const versionOf = (name) => /^v(\d+)\.(\d+)\.(\d+)(?:\+.*)?$/.exec(name)?.slice(1).map(Number);

const isHigher = (a, b) => {
  const index = a.findIndex((part, i) => part !== b[i]);
  return index >= 0 && a[index] > b[index];
};

function isLatest(tag, named, tags) {
  const version = versionOf(tag);
  if (!version) return false;
  if (!named) return true;
  return ![...tags.keys()].some((name) => isHigher(versionOf(name) ?? [], version));
}

function findTag(tags, { commit, tag }) {
  if (tag) {
    if (!tags.has(tag)) throw new Error(`the tag "${tag}" does not exist on the remote`);
    return tag;
  }
  if (!commit) throw new Error('give --commit <sha> or --tag <name>');
  const found = [...tags].filter(([name, sha]) => name.startsWith('v') && sha === commit);
  if (found.length > 1) {
    const names = found.map(([name]) => name).join(', ');
    throw new Error(
      `more than one version tag is on ${commit}: ${names}. Only one can be released`,
    );
  }
  return found[0]?.[0] ?? '';
}

try {
  const { values } = parseArgs({
    options: { commit: { type: 'string' }, tag: { type: 'string' } },
  });
  const tags = readTags(
    execFileSync('git', ['ls-remote', '--tags', 'origin'], { encoding: 'utf-8' }),
  );
  const tag = findTag(tags, values);
  const latest = isLatest(tag, Boolean(values.tag), tags);
  console.log(tag ? `Release tag: ${tag}` : 'No version tag on this commit: nothing to release');
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\nlatest=${latest}\n`);
} catch (error) {
  console.error(`release-tag: ${error.message}`);
  process.exitCode = 1;
}
