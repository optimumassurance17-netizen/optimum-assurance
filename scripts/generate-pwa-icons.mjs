#!/usr/bin/env node
/**
 * Génère les icônes navigateur, Apple et PWA depuis la marque Optimum.
 * Usage: npm run icons:pwa
 */
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { readFile, writeFile } from "node:fs/promises"
import sharp from "sharp"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const publicDir = join(root, "public")
const svg = await readFile(join(publicDir, "branding", "optimum-mark.svg"))
const png = async (size, maskable = false) => {
  const image = sharp(svg).resize(size, size)
  return (maskable ? image.flatten({ background: "#2563eb" }) : image).png().toBuffer()
}

for (const size of [32, 48, 96, 192, 512]) {
  await writeFile(join(publicDir, `icon-${size}.png`), await png(size))
}
for (const size of [192, 512]) {
  await writeFile(join(publicDir, `icon-maskable-${size}.png`), await png(size, true))
}
await writeFile(join(publicDir, "apple-touch-icon.png"), await png(180, true))

const sizes = [16, 32, 48, 96]
const frames = await Promise.all(sizes.map((size) => png(size)))
const directory = Buffer.alloc(6 + 16 * sizes.length)
directory.writeUInt16LE(1, 2) // Ressource ICO (pas CUR).
directory.writeUInt16LE(sizes.length, 4)
let offset = directory.length
frames.forEach((frame, i) => {
  const entry = 6 + 16 * i
  directory[entry] = directory[entry + 1] = sizes[i]
  directory.writeUInt16LE(1, entry + 4)
  directory.writeUInt16LE(32, entry + 6)
  directory.writeUInt32LE(frame.length, entry + 8)
  directory.writeUInt32LE(offset, entry + 12)
  offset += frame.length
})
await writeFile(join(publicDir, "favicon.ico"), Buffer.concat([directory, ...frames]))
