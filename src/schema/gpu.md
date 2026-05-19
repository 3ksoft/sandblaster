## types

### `Particle` <small>struct</small>

<sub>size **32** · align **8** · padded **32**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `pos` | `f32`\[2\] | 8 | vec2<f32> |
| 8 | `prevPos` | `f32`\[2\] | 8 | vec2<f32> |
| 16 | `friction` | `f32` | 4 | 32-bit float |
| 20 | `mass` | `f32` | 4 | 32-bit float |
| 24 | `object_data` | `u32` | 4 | unsigned 32-bit integer |
| 28 | `radius` | `f32` | 4 | 32-bit float |

### `Constraint` <small>struct</small>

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

### `Obstacle` <small>struct</small>

<sub>size **32** · align **16** · padded **32**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `params` | `f32`\[4\] | 16 | vec4<f32> |
| 16 | `pos` | `f32`\[2\] | 8 | vec2<f32> |
| 24 | `object_data` | `u32` | 4 | unsigned 32-bit integer |
| 28 | `rotation` | `f32` | 4 | 32-bit float |

### `MpmParticle` <small>struct</small>

<sub>size **80** · align **8** · padded **80**</sub>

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
| 68 | `type_mat` | `u32` | 4 | unsigned 32-bit integer |
| 72 | `volume` | `f32` | 4 | 32-bit float |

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

### `SimulationParams` <small>struct</small>

<sub>size **128** · align **16** · padded **128**</sub>

| Offset | Field | Type | Size | Notes |
|-------:|-------|------|-----:|-------|
| 0 | `worldBounds` | `f32`\[4\] | 16 | vec4<f32> |
| 16 | `domainOffset` | `f32`\[2\] | 8 | vec2<f32> |
| 24 | `erasePos` | `f32`\[2\] | 8 | vec2<f32> |
| 32 | `gravity` | `f32`\[2\] | 8 | vec2<f32> |
| 40 | `collisionIterations` | `u32` | 4 | unsigned 32-bit integer |
| 44 | `dt` | `f32` | 4 | 32-bit float |
| 48 | `enableEdgeCollisions` | `u32` | 4 | unsigned 32-bit integer |
| 52 | `enableParticleCollisions` | `u32` | 4 | unsigned 32-bit integer |
| 56 | `eraseActive` | `u32` | 4 | unsigned 32-bit integer |
| 60 | `eraseRadiusSq` | `f32` | 4 | 32-bit float |
| 64 | `globalDamping` | `f32` | 4 | 32-bit float |
| 68 | `isPaused` | `u32` | 4 | unsigned 32-bit integer |
| 72 | `mpm_damping` | `f32` | 4 | 32-bit float |
| 76 | `mpm_dx` | `f32` | 4 | 32-bit float |
| 80 | `mpm_gridRes` | `u32` | 4 | unsigned 32-bit integer |
| 84 | `mpm_invDx` | `f32` | 4 | 32-bit float |
| 88 | `mpm_numParticles` | `u32` | 4 | unsigned 32-bit integer |
| 92 | `numCommands` | `u32` | 4 | unsigned 32-bit integer |
| 96 | `numConstraints` | `u32` | 4 | unsigned 32-bit integer |
| 100 | `numObstacles` | `u32` | 4 | unsigned 32-bit integer |
| 104 | `numQueries` | `u32` | 4 | unsigned 32-bit integer |
| 108 | `phase` | `u32` | 4 | unsigned 32-bit integer |
| 112 | `substeps` | `u32` | 4 | unsigned 32-bit integer |
