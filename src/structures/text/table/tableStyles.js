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
