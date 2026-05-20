## types

### `UnifiedParticle` <small>struct</small>

<sub>size **48** · align **8** · padded **48**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `pos` | `f32`\[2\] | 8 | vec2<f32> |
| 8 | `prevPos` | `f32`\[2\] | 8 | vec2<f32> |
| 16 | `friction` | `f32` | 4 | 32-bit float |
| 20 | `hardness` | `f32` | 4 | 32-bit float |
| 24 | `mass` | `f32` | 4 | 32-bit float |
| 28 | `moisture` | `f32` | 4 | 32-bit float |
| 32 | `object_data` | `u32` | 4 | unsigned 32-bit integer |
| 36 | `radius` | `f32` | 4 | 32-bit float |
| 40 | `salinity` | `f32` | 4 | 32-bit float |
| 44 | `temperature` | `f32` | 4 | 32-bit float |

### `UnifiedConstraint` <small>struct</small>

<sub>size **40** · align **8** · padded **40**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `extra` | `f32`\[2\] | 8 | vec2<f32> |
| 8 | `breakThreshold` | `f32` | 4 | 32-bit float |
| 12 | `cType_color` | `u32` | 4 | unsigned 32-bit integer |
| 16 | `compliance` | `f32` | 4 | 32-bit float |
| 20 | `idxA` | `i32` | 4 | signed 32-bit integer |
| 24 | `idxB` | `i32` | 4 | signed 32-bit integer |
| 28 | `idxC` | `i32` | 4 | signed 32-bit integer |
| 32 | `lambda` | `f32` | 4 | 32-bit float |
| 36 | `restValue` | `f32` | 4 | 32-bit float |

### `UnifiedObstacle` <small>struct</small>

<sub>size **32** · align **16** · padded **32**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `params` | `f32`\[4\] | 16 | vec4<f32> |
| 16 | `pos` | `f32`\[2\] | 8 | vec2<f32> |
| 24 | `object_data` | `u32` | 4 | unsigned 32-bit integer |
| 28 | `rotation` | `f32` | 4 | 32-bit float |

### `UnifiedMpmParticle` <small>struct</small>

<sub>size **88** · align **8** · padded **88**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `C0` | `f32`\[2\] | 8 | vec2<f32> |
| 8 | `C1` | `f32`\[2\] | 8 | vec2<f32> |
| 16 | `F0` | `f32`\[2\] | 8 | vec2<f32> |
| 24 | `F1` | `f32`\[2\] | 8 | vec2<f32> |
| 32 | `pos` | `f32`\[2\] | 8 | vec2<f32> |
| 40 | `vel` | `f32`\[2\] | 8 | vec2<f32> |
| 48 | `J` | `f32` | 4 | 32-bit float |
| 52 | `bulkModulus` | `f32` | 4 | 32-bit float |
| 56 | `color` | `u32` | 4 | unsigned 32-bit integer |
| 60 | `gamma` | `f32` | 4 | 32-bit float |
| 64 | `mass` | `f32` | 4 | 32-bit float |
| 68 | `salinity` | `f32` | 4 | 32-bit float |
| 72 | `temperature` | `f32` | 4 | 32-bit float |
| 76 | `type_mat` | `u32` | 4 | unsigned 32-bit integer |
| 80 | `volume` | `f32` | 4 | 32-bit float |

### `GridCell` <small>struct</small>

<sub>size **64** · align **4** · padded **64**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `_pad` | `f32` | 4 | 32-bit float |
| 4 | `ch4` | `f32` | 4 | 32-bit float |
| 8 | `co2` | `f32` | 4 | 32-bit float |
| 12 | `div` | `f32` | 4 | 32-bit float |
| 16 | `gas_density` | `f32` | 4 | 32-bit float |
| 20 | `gas_pressure` | `f32` | 4 | 32-bit float |
| 24 | `gas_u` | `f32` | 4 | 32-bit float |
| 28 | `gas_v` | `f32` | 4 | 32-bit float |
| 32 | `h2o_gas` | `f32` | 4 | 32-bit float |
| 36 | `o2` | `f32` | 4 | 32-bit float |
| 40 | `solid` | `f32` | 4 | 32-bit float |
| 44 | `temperature` | `f32` | 4 | 32-bit float |
| 48 | `water_density` | `f32` | 4 | 32-bit float |
| 52 | `water_pressure` | `f32` | 4 | 32-bit float |
| 56 | `water_u` | `f32` | 4 | 32-bit float |
| 60 | `water_v` | `f32` | 4 | 32-bit float |

### `Query` <small>struct</small>

<sub>size **32** · align **8** · padded **32**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `dir_or_radius` | `f32`\[2\] | 8 | vec2<f32> |
| 8 | `origin` | `f32`\[2\] | 8 | vec2<f32> |
| 16 | `mask` | `u32` | 4 | unsigned 32-bit integer |
| 20 | `maxDist` | `f32` | 4 | 32-bit float |
| 24 | `qType` | `u32` | 4 | unsigned 32-bit integer |

### `QueryResult` <small>struct</small>

<sub>size **96** · align **8** · padded **96**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `hitNormal` | `f32`\[2\] | 8 | vec2<f32> |
| 8 | `hitPos` | `f32`\[2\] | 8 | vec2<f32> |
| 16 | `count` | `u32` | 4 | unsigned 32-bit integer |
| 20 | `distance` | `f32` | 4 | 32-bit float |
| 24 | `hitIdx` | `i32` | 4 | signed 32-bit integer |
| 28 | `hitType` | `u32` | 4 | unsigned 32-bit integer |
| 32 | `hits` | `i32`\[16\] | 64 |  |

### `UnifiedSimulationParams` <small>struct</small>

<sub>size **192** · align **16** · padded **192**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `worldBounds` | `f32`\[4\] | 16 | vec4<f32> |
| 16 | `domainOffset` | `f32`\[2\] | 8 | vec2<f32> |
| 24 | `erasePos` | `f32`\[2\] | 8 | vec2<f32> |
| 32 | `gravity` | `f32`\[2\] | 8 | vec2<f32> |
| 40 | `waterBrushPos` | `f32`\[2\] | 8 | vec2<f32> |
| 48 | `ambientTemp` | `f32` | 4 | 32-bit float |
| 52 | `collisionIterations` | `u32` | 4 | unsigned 32-bit integer |
| 56 | `condensationRate` | `f32` | 4 | 32-bit float |
| 60 | `dt` | `f32` | 4 | 32-bit float |
| 64 | `enableEdgeCollisions` | `u32` | 4 | unsigned 32-bit integer |
| 68 | `enableParticleCollisions` | `u32` | 4 | unsigned 32-bit integer |
| 72 | `eraseActive` | `u32` | 4 | unsigned 32-bit integer |
| 76 | `eraseRadiusSq` | `f32` | 4 | 32-bit float |
| 80 | `evaporationRate` | `f32` | 4 | 32-bit float |
| 84 | `globalDamping` | `f32` | 4 | 32-bit float |
| 88 | `heatRelease` | `f32` | 4 | 32-bit float |
| 92 | `ignitionTemp` | `f32` | 4 | 32-bit float |
| 96 | `isPaused` | `u32` | 4 | unsigned 32-bit integer |
| 100 | `mpm_damping` | `f32` | 4 | 32-bit float |
| 104 | `mpm_dx` | `f32` | 4 | 32-bit float |
| 108 | `mpm_gridRes` | `u32` | 4 | unsigned 32-bit integer |
| 112 | `mpm_invDx` | `f32` | 4 | 32-bit float |
| 116 | `mpm_numParticles` | `u32` | 4 | unsigned 32-bit integer |
| 120 | `numCommands` | `u32` | 4 | unsigned 32-bit integer |
| 124 | `numConstraints` | `u32` | 4 | unsigned 32-bit integer |
| 128 | `numObstacles` | `u32` | 4 | unsigned 32-bit integer |
| 132 | `numQueries` | `u32` | 4 | unsigned 32-bit integer |
| 136 | `phase` | `u32` | 4 | unsigned 32-bit integer |
| 140 | `reactionRate` | `f32` | 4 | 32-bit float |
| 144 | `substeps` | `u32` | 4 | unsigned 32-bit integer |
| 148 | `waterBrushActive` | `u32` | 4 | unsigned 32-bit integer |
| 152 | `waterBrushRadius` | `f32` | 4 | 32-bit float |
| 156 | `waterBrushStrength` | `f32` | 4 | 32-bit float |
| 160 | `waterDensityDissipation` | `f32` | 4 | 32-bit float |
| 164 | `waterRenderThreshold` | `f32` | 4 | 32-bit float |
| 168 | `waterThreshold` | `f32` | 4 | 32-bit float |
| 172 | `waterVaporThreshold` | `f32` | 4 | 32-bit float |
| 176 | `waterVelocityDissipation` | `f32` | 4 | 32-bit float |
