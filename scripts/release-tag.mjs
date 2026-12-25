// Finds the version tag a CI run has to publish, whether its release is the "Latest" one, and whether the
// run has to create the tag first. Writes `tag=…`, `latest=true|false`, `create=true|false` and
// `summary=…` (the annotation of a tag to create) to $GITHUB_OUTPUT and the tag to the console. It reads
// the tags of the remote, because the checkout of a CI run has none. It creates nothing itself.
//
//   node scripts/release-tag.mjs --commit <sha>   the v* tag on this commit. Without one, a release commit
//                                                 names the tag to create; any other commit is fine: tag=
//   node scripts/release-tag.mjs --tag <name> --ref <git ref> --summary=<text>
//                                                 this tag; when it does not exist, the tag to create
//
// A release commit has the subject `chore(release): X.Y.Z` and a line `Release-Summary: <text>` in its
// body, the annotation of its tag vX.Y.Z. It is the commit itself or, for a merge commit, the merge's
// second parent, so the checkout must hold the commit's parents: git shows a commit at the edge of a
// shallow clone as one without parents.
//
// A normal version is the latest, a pre-release never is. A named tag may be an older one that was left
// behind, so it is the latest only when no normal version is higher.
//
// Exits 1 when more than one v* tag is on the commit, when a release commit has no summary or its version
// is already tagged elsewhere, and when a named tag does not exist and cannot be created: only a run on
// main creates one, and only with a version as its name and with a summary of one line.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const REF = 'refs/tags/';
const PEELED = '^{}';

// Loose on purpose about leading zeros and the like: release-check.mjs holds the tag to strict SemVer.
const VERSION = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?`;
const NEW_TAG = new RegExp(`^v${VERSION}$`);
const RELEASE_SUBJECT = new RegExp(`^chore\\(release\\): (${VERSION})$`);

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

/** The annotation of a tag to create, which has to fit on one line of $GITHUB_OUTPUT. */
function checkSummary(text, missing) {
  if (/\p{Cc}/u.test(text))
    throw new Error('the summary must be one line without control characters');
  const summary = text.trim();
  if (!summary) throw new Error(missing);
  return summary;
}

const readCommit = (sha, format) =>
  execFileSync('git', ['log', '-1', `--format=${format}`, sha], { encoding: 'utf-8' }).trim();

/** The release commit a push brought: the pushed commit itself or, for a merge, its second parent. */
function findReleaseCommit(commit) {
  const secondParent = readCommit(commit, '%P').split(' ')[1];
  for (const sha of [commit, secondParent].filter(Boolean)) {
    const version = RELEASE_SUBJECT.exec(readCommit(sha, '%s'))?.[1];
    if (version) return { sha, tag: `v${version}` };
  }
  return undefined;
}

const existing = (tag) => ({ tag, create: false, summary: '' });
const NOTHING = existing('');

function planNamed(tags, { tag, ref, summary = '' }) {
  if (tags.has(tag)) return existing(tag);
  const absent = `the tag "${tag}" does not exist on the remote`;
  if (!NEW_TAG.test(tag)) throw new Error(`${absent}, and it is no version tag such as v0.3.0`);
  if (ref !== 'refs/heads/main') throw new Error(`${absent}, and only a run on main creates it`);
  return { tag, create: true, summary: checkSummary(summary, `${absent}: give a summary`) };
}

function planCommit(tags, commit) {
  const found = [...tags].filter(([name, sha]) => name.startsWith('v') && sha === commit);
  if (found.length > 1) {
    const names = found.map(([name]) => name).join(', ');
    throw new Error(
      `more than one version tag is on ${commit}: ${names}. Only one can be released`,
    );
  }
  if (found.length === 1) return existing(found[0][0]);

  const release = findReleaseCommit(commit);
  if (!release) return NOTHING;
  const { sha, tag } = release;
  // A later merge can bring in a release commit that carries its tag: that version is done.
  if (tags.get(tag) === sha) return NOTHING;
  if (tags.has(tag))
    throw new Error(`${sha} releases ${tag}, but that tag is already on ${tags.get(tag)}`);
  const line = /^Release-Summary:(.*)$/m.exec(readCommit(sha, '%b'))?.[1] ?? '';
  const missing = `the release commit ${sha} has no "Release-Summary: <text>" line in its body`;
  return { tag, create: true, summary: checkSummary(line, missing) };
}

function plan(tags, values) {
  if (values.tag) return planNamed(tags, values);
  if (!values.commit) throw new Error('give --commit <sha> or --tag <name>');
  return planCommit(tags, values.commit);
}

try {
  const { values } = parseArgs({
    options: {
      commit: { type: 'string' },
      tag: { type: 'string' },
      ref: { type: 'string' },
      summary: { type: 'string' },
    },
  });
  const tags = readTags(
    execFileSync('git', ['ls-remote', '--tags', 'origin'], { encoding: 'utf-8' }),
  );
  const { tag, create, summary } = plan(tags, values);
  const latest = isLatest(tag, Boolean(values.tag), tags);
  if (!tag) console.log('No version tag for this commit: nothing to release');
  else console.log(`Release tag: ${tag}${create ? ' (to be created)' : ''}`);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `tag=${tag}\nlatest=${latest}\ncreate=${create}\nsummary=${summary}\n`,
    );
} catch (error) {
  console.error(`release-tag: ${error.message}`);
  process.exitCode = 1;
}
