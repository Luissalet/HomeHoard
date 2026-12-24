module.exports = function (api) {
  api.cache(true);
  return {
    // El JSX pasa por src/spoken, que dice en inglés las frases de la app cuando toca.
    presets: [['babel-preset-expo', { jsxImportSource: require('path').join(__dirname, 'src', 'spoken') }]],
    // react-native-reanimated/plugin DEBE ir el último.
    plugins: ['react-native-reanimated/plugin'],
  };
};
