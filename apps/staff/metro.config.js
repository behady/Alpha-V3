const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const root = path.resolve(__dirname, "../..");
const config = getDefaultConfig(__dirname);

// The website's pure logic files (see shared-libs.json) live outside this folder; Metro must watch them.
config.watchFolders = [path.join(root, "src")];
// Shared files import no packages at all (tests/staffApp/sharedLibs.test.mts proves it), so package
// resolution stays Expo's default.

module.exports = config;
