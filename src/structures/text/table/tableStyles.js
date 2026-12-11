// The glyph order follows the four direction bits: up, right, down, left.
const tableStyles = Object.freeze({
    ascii: " |-+||++-+-+++++",
    square: " ╵╶└╷│┌├╴┘─┴┐┤┬┼",
    rounded: " ╵╶╰╷│╭├╴╯─┴╮┤┬┼",
    heavy: " ╹╺┗╻┃┏┣╸┛━┻┓┫┳╋",
    double: " ║═╚║║╔╠═╝═╩╗╣╦╬",
    outline: { glyphs: " ╵╶└╷│┌├╴┘─┴┐┤┬┼", horizontalRules: "frame", verticalRules: "frame" },
    horizontal: { glyphs: " ╵╶└╷│┌├╴┘─┴┐┤┬┼", verticalRules: "none" },
    borderless: { glyphs: " ╵╶└╷│┌├╴┘─┴┐┤┬┼", horizontalRules: "none", verticalRules: "none" }
});

export default tableStyles;
