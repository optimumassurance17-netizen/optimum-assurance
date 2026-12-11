// Tests Node hors Next : neutralise uniquement le marqueur server-only.
// La condition react-server globale casse le réconciliateur de @react-pdf.
const Module = require("node:module")
const marker = require.resolve("server-only")
const stub = new Module(marker)
stub.loaded = true
require.cache[marker] = stub
