// Where the app finds its big logo picture (the empty screens, and the lock screen in js/player.js).
// The one-file build (tools/build-single.cjs) swaps this file for one with the picture built in,
// so the app can open from a single file with no folders next to it.
// The small logo badge in the top bar (phone) and in the side rail (PC) is not a picture: css/app.css draws it (.logo)
// from the colors of the theme, so it changes with the theme.
export const ICON_BIG = 'icons/icon-512-v2.png';
