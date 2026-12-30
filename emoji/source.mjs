// Where the sprites come from: a fixed commit of Fluent Emoji, so a build can't
// change because their main branch did. fluent-index.json maps emoji to paths in
// this commit, so re-run scripts/build-emoji-index.mjs after moving it.
export const FLUENT_COMMIT = '1ffb34c752ecf5d402f04cfb4b392c77f57c54bc'
export const FLUENT = `https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@${FLUENT_COMMIT}`
