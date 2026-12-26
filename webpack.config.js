const path = require("node:path");
const { DefinePlugin } = require("webpack");

// `--env e2e` builds e2e-build/extension.js, which also exposes the operations to the end-to-end tests.
module.exports = (env = {}) => ({
  entry: "./src/index.ts",
  mode: "production",
  module: {
    rules: [
      { test: /\.tsx?$/, use: "ts-loader", exclude: /node_modules/ },
      // Theme and module stylesheets are embedded as strings and injected into style slots.
      { test: /\.css$/, type: "asset/source" },
    ],
  },
  resolve: { extensions: [".tsx", ".ts", ".js"] },
  // Roam provides these at runtime; the bundle must not ship its own copies.
  externals: {
    react: "React",
    "react-dom": "ReactDOM",
    "@blueprintjs/core": ["Blueprint", "Core"],
  },
  externalsType: "window",
  output: {
    filename: "extension.js",
    path: path.resolve(__dirname, env.e2e ? "e2e-build" : "."),
    library: { type: "module" },
  },
  plugins: [new DefinePlugin({ __E2E__: JSON.stringify(!!env.e2e) })],
  experiments: { outputModule: true },
  performance: { maxAssetSize: 200 * 1024, maxEntrypointSize: 200 * 1024, hints: "error" },
});
