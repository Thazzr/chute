#!/usr/bin/env pwsh
# Regenerates CHANGELOG.md from the Conventional Commits history with git-cliff (over the whole history).
#
# CHANGELOG.md is NEVER edited by hand - always use this script.
#
# Versioning: SemVer 0.MINOR.PATCH (see CLAUDE.md -> "Versioning"). A version is released at the end of every
# completed phase (MINOR if the phase contains >=1 feat/breaking commit, otherwise PATCH).
# cliff.toml groups CHANGELOG.md by the existing tags; what came after the last one is [Unreleased].
#
# Usual use (after a commit, without a version bump):
#   pwsh tools/update-changelog.ps1
#   git commit -m "docs(changelog): update" CHANGELOG.md   # does not itself show up in the changelog
#
# A release. -Tag writes the unreleased commits as that version and does not create the tag: the changelog
# belongs into the release commit, and the tag onto it or onto the merge commit that brings it to main.
#   1. raise the version in package.json, package-lock.json, public/appinfo.json and service/package.json
#   2. pwsh tools/update-changelog.ps1 -Tag v0.2.0
#   3. commit those files and CHANGELOG.md as "chore(release): 0.2.0" (cliff.toml leaves that commit out)
# Then CI sets the tag (.github/workflows/ci.yml):
#   4. give the release commit's body the line "Release-Summary: Short description of the phase"
#   5. push it to main as the last commit, or merge its branch with it as the last commit (no squash merge)
# or the tag is set locally, on the last commit of the push:
#   4. git tag -a v0.2.0 -m "Short description of the phase"
#   5. git push --atomic origin main v0.2.0
#
# Prerequisite: `npm ci` (git-cliff is a devDependency and runs through npx, without a download).
param(
    [string]$Tag
)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    $cliffArgs = @('-c', 'cliff.toml', '-o', 'CHANGELOG.md')
    if ($Tag) {
        if (git tag --list $Tag) { throw "The tag $Tag already exists." }
        $cliffArgs += @('--tag', $Tag)
    }

    # --no-install: never fetch a package from the network if git-cliff is missing from node_modules.
    & npx --no-install git-cliff @cliffArgs
    if ($LASTEXITCODE -ne 0) { throw "git-cliff failed (exit code $LASTEXITCODE)." }
    Write-Host "CHANGELOG.md regenerated."
}
finally {
    Pop-Location
}
