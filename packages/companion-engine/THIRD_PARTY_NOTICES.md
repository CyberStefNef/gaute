# react-shimeji

The boundary tests and clamp helper in `src/geometry.ts` are adapted from
CarbonNeuron/react-shimeji, `packages/core/src/physics.ts`, version 0.3.9,
commit `35b507062be71e8b9dbea6d20b77a9901dfe9114`:
https://github.com/CarbonNeuron/react-shimeji/tree/35b507062be71e8b9dbea6d20b77a9901dfe9114

Upstream author: CarbonNeuron and react-shimeji contributors. Both the upstream
README and npm package declare MIT. The pinned repository and published tarball
contain no separate LICENSE file or copyright notice; none has been invented
or removed here. The MIT permission and warranty terms are reproduced in LICENSE.

Changes: independent geometry types, configurable edge tolerance, and Reanimated
worklet annotations. The portable planner, registry, and adapters are original
implementations. This is a small extraction, not a full fork or a compatible
implementation of Shimeji XML behavior packs. No third-party character art,
character packs, expression evaluator, DOM renderer, or legacy pixel physics is
included. Gaute artwork is supplied by the host application, outside this package.

# Terrain data and decoding

Water and bridge geometry is supplied by the host application from its Protomaps v4 map archives, derived from OpenStreetMap data. The package accepts an archive tile reader and does not contact a separate tile host. Hosts must show the data providers' attribution. The Gaute map includes those credits.
Tiles are not bundled into this package.

MVT decoding uses `@mapbox/vector-tile` (BSD-3-Clause) and `pbf` (BSD-3-Clause),
distributed as dependencies with their original licenses.
