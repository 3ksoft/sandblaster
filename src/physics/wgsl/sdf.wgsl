fn rotate(v: vec2<f32>, angle: f32) -> vec2<f32> {
    let s = sin(angle); let c = cos(angle);
    return vec2<f32>(v.x * c - v.y * s, v.x * s + v.y * c);
}

fn getSDFInfo(p: vec2<f32>, obs: Obstacle) -> vec3<f32> {
    let localP = rotate(p - obs.pos, -obs.rotation);
    let type_id = obs.object_data & 0xFFu;
    var info = vec3<f32>(1000.0, 0.0, 1.0);
    if (type_id == 0u) {
        let dist = length(localP) - obs.params.x;
        let lpLen = length(localP);
        let n = select(normalize(localP), vec2<f32>(0.0, 1.0), dist < 0.0001 && lpLen < 0.0001);
        info = vec3<f32>(dist, n.x, n.y);
    } else if (type_id == 1u || type_id == 2u) {
        let b = obs.params.xy;
        let d = abs(localP) - b;
        let dist = length(max(d, vec2<f32>(0.0))) + min(max(d.x, d.y), 0.0);
        var n: vec2<f32> = vec2<f32>(0.0);
        if (d.x > 0.0 && d.y > 0.0) { n = normalize(vec2<f32>(sign(localP.x) * d.x, sign(localP.y) * d.y)); } 
        else if (d.x > d.y) { n = vec2<f32>(sign(localP.x), 0.0); } 
        else { n = vec2<f32>(0.0, sign(localP.y)); }
        if (type_id == 2u) { info = vec3<f32>(-dist, -n.x, -n.y); } else { info = vec3<f32>(dist, n.x, n.y); }
    } else if (type_id == 3u) {
        let b = obs.params.xy; let r = obs.params.z; let q = abs(localP) - b + r;
        let dist = min(max(q.x, q.y), 0.0) + length(max(q, vec2<f32>(0.0))) - r;
        var n: vec2<f32> = vec2<f32>(0.0);
        if (q.x > 0.0 || q.y > 0.0) { n = normalize(max(q, vec2<f32>(0.0))) * vec2<f32>(sign(localP.x), sign(localP.y)); }
        else { n = select(vec2<f32>(0.0, sign(localP.y)), vec2<f32>(sign(localP.x), 0.0), q.x > q.y); }
        info = vec3<f32>(dist, n.x, n.y);
    }
    let worldN = rotate(info.yz, obs.rotation);
    return vec3<f32>(info.x, worldN.x, worldN.y);
}

@group(1) @binding(0) var terrain_mask: texture_2d<f32>;

@compute @workgroup_size(16, 16)
fn sdf_init(@builtin(global_invocation_id) id: vec3<u32>) {
    let x = id.x;
    let y = id.y;
    if (x >= 256u || y >= 512u) { return; }

    let cw = 256.0;
    let ch = 512.0;
    let uv = vec2<f32>(f32(x) / cw, f32(y) / ch);

    let mask_size = textureDimensions(terrain_mask);
    let mx = u32(uv.x * f32(mask_size.x));
    let my = u32(uv.y * f32(mask_size.y));
    let col = textureLoad(terrain_mask, vec2<u32>(mx, my), 0);
    let is_solid = col.a > 0.5;

    var is_boundary = false;
    if (is_solid) {
        for (var dy = -1i; dy <= 1i; dy++) {
            for (var dx = -1i; dx <= 1i; dx++) {
                if (abs(dx) + abs(dy) != 1i) { continue; }
                let nx = i32(x) + dx;
                let ny = i32(y) + dy;
                if (nx >= 0 && nx < 256 && ny >= 0 && ny < 512) {
                    let nuv = vec2<f32>(f32(nx) / cw, f32(ny) / ch);
                    let nmx = u32(nuv.x * f32(mask_size.x));
                    let nmy = u32(nuv.y * f32(mask_size.y));
                    let ncol = textureLoad(terrain_mask, vec2<u32>(nmx, nmy), 0);
                    if (ncol.a <= 0.5) {
                        is_boundary = true;
                        break;
                    }
                } else {
                    is_boundary = true;
                    break;
                }
            }
            if (is_boundary) { break; }
        }
    }

    let idx = y * 256u + x;
    if (is_boundary) {
        physics_data.jfa_seeds[idx] = vec2<f32>(f32(x), f32(y));
    } else {
        physics_data.jfa_seeds[idx] = vec2<f32>(-1e6, -1e6);
    }
}

@compute @workgroup_size(16, 16)
fn sdf_step_to_ping(@builtin(global_invocation_id) id: vec3<u32>) {
    let x = id.x;
    let y = id.y;
    if (x >= 256u || y >= 512u) { return; }

    let idx = y * 256u + x;
    let step = i32(params.pad);

    var best_seed = physics_data.jfa_seeds_ping[idx];
    var min_dist_sq = 1e12;
    if (best_seed.x > -1e5) {
        let d = vec2<f32>(f32(x), f32(y)) - best_seed;
        min_dist_sq = dot(d, d);
    }

    for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
            let nx = i32(x) + dx * step;
            let ny = i32(y) + dy * step;
            if (nx >= 0 && nx < 256 && ny >= 0 && ny < 512) {
                let n_idx = u32(ny) * 256u + u32(nx);
                let seed = physics_data.jfa_seeds_ping[n_idx];
                if (seed.x > -1e5) {
                    let d = vec2<f32>(f32(x), f32(y)) - seed;
                    let dist_sq = dot(d, d);
                    if (dist_sq < min_dist_sq) {
                        min_dist_sq = dist_sq;
                        best_seed = seed;
                    }
                }
            }
        }
    }

    physics_data.jfa_seeds[idx] = best_seed;
}

@compute @workgroup_size(16, 16)
fn sdf_step_to_pong(@builtin(global_invocation_id) id: vec3<u32>) {
    let x = id.x;
    let y = id.y;
    if (x >= 256u || y >= 512u) { return; }

    let idx = y * 256u + x;
    let step = i32(params.pad);

    var best_seed = physics_data.jfa_seeds[idx];
    var min_dist_sq = 1e12;
    if (best_seed.x > -1e5) {
        let d = vec2<f32>(f32(x), f32(y)) - best_seed;
        min_dist_sq = dot(d, d);
    }

    for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
            let nx = i32(x) + dx * step;
            let ny = i32(y) + dy * step;
            if (nx >= 0 && nx < 256 && ny >= 0 && ny < 512) {
                let n_idx = u32(ny) * 256u + u32(nx);
                let seed = physics_data.jfa_seeds[n_idx];
                if (seed.x > -1e5) {
                    let d = vec2<f32>(f32(x), f32(y)) - seed;
                    let dist_sq = dot(d, d);
                    if (dist_sq < min_dist_sq) {
                        min_dist_sq = dist_sq;
                        best_seed = seed;
                    }
                }
            }
        }
    }

    physics_data.jfa_seeds_ping[idx] = best_seed;
}

@compute @workgroup_size(16, 16)
fn sdf_finalize(@builtin(global_invocation_id) id: vec3<u32>) {
    let x = id.x;
    let y = id.y;
    if (x >= 256u || y >= 512u) { return; }

    let idx = y * 256u + x;
    let seed = physics_data.jfa_seeds_ping[idx];

    let cw = 256.0;
    let ch = 512.0;
    let uv = vec2<f32>(f32(x) / cw, f32(y) / ch);

    let mask_size = textureDimensions(terrain_mask);
    let mx = u32(uv.x * f32(mask_size.x));
    let my = u32(uv.y * f32(mask_size.y));
    let col = textureLoad(terrain_mask, vec2<u32>(mx, my), 0);
    let is_solid = col.a > 0.5;

    var dist = 1000.0;
    if (seed.x > -1e5) {
        let diff = vec2<f32>(f32(x), f32(y)) - seed;
        dist = length(diff);
    }

    let pixel_size = 51.2 / 256.0;
    var dist_meters = dist * pixel_size;

    if (is_solid) {
        dist_meters = -dist_meters;
    }

    physics_data.terrain_sdf[idx] = dist_meters;
}