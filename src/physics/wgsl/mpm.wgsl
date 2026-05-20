@compute @workgroup_size(64)
fn mpm_erase(@builtin(global_invocation_id) id: vec3<u32>) {
    let p = id.x; if (p >= params.mpm_numParticles) { return; }
    var pt = physics_data.mpm_particles[p];
    if (pt.mass <= 0.0) { return; }
    if (params.eraseActive == 1u) {
        let dx = pt.pos.x - params.erasePos.x;
        let dy = pt.pos.y - params.erasePos.y;
        if (dx*dx + dy*dy < params.eraseRadiusSq) {
            pt.mass = 0.0;
            pt.volume = 0.0;
            pt.vel = vec2<f32>(0.0);
            pt.C0 = vec2<f32>(0.0, 0.0);
            pt.C1 = vec2<f32>(0.0, 0.0);
            pt.F0 = vec2<f32>(1.0, 0.0);
            pt.F1 = vec2<f32>(0.0, 1.0);
            physics_data.mpm_particles[p] = pt;
        }
    }
}

@compute @workgroup_size(64)
fn mpm_clear_grid(@builtin(global_invocation_id) id: vec3<u32>) {
    let idx = id.x; if (idx >= params.mpm_gridRes * params.mpm_gridRes) { return; }
    atomicStore(&physics_data.mpm_grid[idx].mass, 0);
    atomicStore(&physics_data.mpm_grid[idx].velX, 0);
    atomicStore(&physics_data.mpm_grid[idx].velY, 0);
}

@compute @workgroup_size(64)
fn mpm_p2g(@builtin(global_invocation_id) id: vec3<u32>) {
    let p = id.x; if (p >= params.mpm_numParticles) { return; }
    var pt = physics_data.mpm_particles[p]; if (pt.mass <= 0.0) { return; }
    let gridRes = i32(params.mpm_gridRes);
    let invDx = params.mpm_invDx;
    let dx = params.mpm_dx;
    let domain_offset = params.domainOffset;

    // Zabezpieczenie cząstek przed wyjściem poza bezpieczny obszar interpolacji B-spline
    let margin = 2.0 * dx;
    let min_x = domain_offset.x + margin;
    let max_x = domain_offset.x + f32(gridRes) * dx - margin;
    let min_y = domain_offset.y + margin;
    let max_y = domain_offset.y + f32(gridRes) * dx - margin;
    pt.pos.x = clamp(pt.pos.x, min_x, max_x);
    pt.pos.y = clamp(pt.pos.y, min_y, max_y);

    let base_x = clamp(i32((pt.pos.x - domain_offset.x) * invDx - 0.5), 0, gridRes - 3);
    let base_y = clamp(i32((pt.pos.y - domain_offset.y) * invDx - 0.5), 0, gridRes - 3);
    let fx = (pt.pos.x - domain_offset.x) * invDx - f32(base_x);
    let fy = (pt.pos.y - domain_offset.y) * invDx - f32(base_y);
    let wx = array<f32, 3>(0.5 * (1.5 - fx) * (1.5 - fx), 0.75 - (fx - 1.0) * (fx - 1.0), 0.5 * (fx - 0.5) * (fx - 0.5));
    let wy = array<f32, 3>(0.5 * (1.5 - fy) * (1.5 - fy), 0.75 - (fy - 1.0) * (fy - 1.0), 0.5 * (fy - 0.5) * (fy - 0.5));
    var stress00 = 0.0; var stress01 = 0.0; var stress10 = 0.0; var stress11 = 0.0;
    var buoyancy_impulse = 0.0;
    if (pt.type_mat == 0u || pt.type_mat == 1u) {
        let J_clamp = clamp(pt.J, 0.1, 2.0);
        // Cap the EOS pressure: with gamma=7 a transient over-compression (J→0.5) sends
        // pressure to ~1e5 and at the J=0.1 clamp to ~1e9, which launches particles
        // ("explosion" when water slams into the floor after a tall fall). Capping at a
        // few × bulkModulus keeps incompressible feel at normal compression but bounds the spike.
        var pressure = pt.bulkModulus * (pow(J_clamp, -pt.gamma) - 1.0);
        pressure = clamp(pressure, -pt.bulkModulus, pt.bulkModulus * 5.0);
        let volDt = params.dt * 4.0 * invDx * invDx * pt.volume;
        stress00 = volDt * pressure;
        stress11 = volDt * pressure;

        // Sztuczna pływalność dla ropy
        if (pt.type_mat == 1u && pt.J < 1.0) {
            let up_accel = min((1.0 - pt.J) * 150.0, 18.0);
            buoyancy_impulse = up_accel * pt.mass * params.dt;
        }
    }
    for (var i = 0; i < 3; i++) {
        for (var j = 0; j < 3; j++) {
            let grid_idx = (base_y + j) * gridRes + (base_x + i);
            let weight = wx[i] * wy[j];
            let dpos_x = (f32(i) - fx) * dx;
            let dpos_y = (f32(j) - fy) * dx;
            let m = weight * pt.mass;
            let vx = weight * (pt.mass * pt.vel.x + (pt.mass*pt.C0.x + stress00) * dpos_x + (pt.mass*pt.C0.y + stress01) * dpos_y);
            let vy = weight * (pt.mass * pt.vel.y + (pt.mass*pt.C1.x + stress10) * dpos_x + (pt.mass*pt.C1.y + stress11) * dpos_y) + weight * buoyancy_impulse;
            atomicAdd(&physics_data.mpm_grid[grid_idx].mass, i32(m * MPM_FP_SCALE));
            atomicAdd(&physics_data.mpm_grid[grid_idx].velX, i32(vx * MPM_FP_SCALE));
            atomicAdd(&physics_data.mpm_grid[grid_idx].velY, i32(vy * MPM_FP_SCALE));
        }
    }
    physics_data.mpm_particles[p] = pt;
}

@compute @workgroup_size(64)
fn mpm_grid_solve(@builtin(global_invocation_id) id: vec3<u32>) {
    let gridRes = i32(params.mpm_gridRes); let idx = i32(id.x); if (idx >= gridRes * gridRes) { return; }
    let m_int = atomicLoad(&physics_data.mpm_grid[idx].mass);
    if (m_int > 0) {
        let m = f32(m_int) / MPM_FP_SCALE;
        var vx = f32(atomicLoad(&physics_data.mpm_grid[idx].velX)) / MPM_FP_SCALE / m;
        var vy = f32(atomicLoad(&physics_data.mpm_grid[idx].velY)) / MPM_FP_SCALE / m;
        vx *= params.mpm_damping;
        vy *= params.mpm_damping;
        vy += params.gravity.y * params.dt; vx += params.gravity.x * params.dt;
        let domain_offset = params.domainOffset;
        let gx = f32(idx % gridRes) * params.mpm_dx + domain_offset.x;
        let gy = f32(idx / gridRes) * params.mpm_dx + domain_offset.y;
        var minD = 1000.0; var bestN = vec2<f32>(0.0, 1.0);
        for (var i = 0u; i < params.numObstacles; i++) {
            let info = getSDFInfo(vec2<f32>(gx, gy), obstacles[i]);
            if (info.x < minD) { minD = info.x; bestN = info.yz; }
        }
        if (minD <= 0.0) {
            let vn = vx * bestN.x + vy * bestN.y; if (vn < 0.0) {
                let vtX = vx - vn * bestN.x; let vtY = vy - vn * bestN.y; let vtNorm = length(vec2<f32>(vtX, vtY));
                vx -= vn * bestN.x; vy -= vn * bestN.y;
                if (vtNorm > 1e-6) {
                    let scale = max(0.0, 1.0 - (0.5 * abs(vn)) / vtNorm);
                    vx = vtX * scale; vy = vtY * scale;
                } else { vx = 0.0; vy = 0.0; }
            }
        }
        atomicStore(&physics_data.mpm_grid[idx].velX, i32(vx * m * MPM_FP_SCALE));
        atomicStore(&physics_data.mpm_grid[idx].velY, i32(vy * m * MPM_FP_SCALE));
    }
}

@compute @workgroup_size(64)
fn mpm_g2p(@builtin(global_invocation_id) id: vec3<u32>) {
    let p = id.x; if (p >= params.mpm_numParticles) { return; }
    var pt = physics_data.mpm_particles[p]; if (pt.mass <= 0.0) { return; }
    let gridRes = i32(params.mpm_gridRes);
    let invDx = params.mpm_invDx;
    let dx = params.mpm_dx;
    let domain_offset = params.domainOffset;

    // Zabezpieczenie przed ekstrapolacją na granicach siatki wejściowej
    let margin = 2.0 * dx;
    let min_x = domain_offset.x + margin;
    let max_x = domain_offset.x + f32(gridRes) * dx - margin;
    let min_y = domain_offset.y + margin;
    let max_y = domain_offset.y + f32(gridRes) * dx - margin;
    pt.pos.x = clamp(pt.pos.x, min_x, max_x);
    pt.pos.y = clamp(pt.pos.y, min_y, max_y);

    let base_x = clamp(i32((pt.pos.x - domain_offset.x) * invDx - 0.5), 0, gridRes - 3);
    let base_y = clamp(i32((pt.pos.y - domain_offset.y) * invDx - 0.5), 0, gridRes - 3);
    let fx = (pt.pos.x - domain_offset.x) * invDx - f32(base_x);
    let fy = (pt.pos.y - domain_offset.y) * invDx - f32(base_y);
    let wx = array<f32, 3>(0.5 * (1.5 - fx) * (1.5 - fx), 0.75 - (fx - 1.0) * (fx - 1.0), 0.5 * (fx - 0.5) * (fx - 0.5));
    let wy = array<f32, 3>(0.5 * (1.5 - fy) * (1.5 - fy), 0.75 - (fy - 1.0) * (fy - 1.0), 0.5 * (fy - 0.5) * (fy - 0.5));
    var new_vx = 0.0; var new_vy = 0.0; var c00 = 0.0; var c01 = 0.0; var c10 = 0.0; var c11 = 0.0;
    for (var i = 0; i < 3; i++) {
        for (var j = 0; j < 3; j++) {
            let w = wx[i] * wy[j];
            let grid_idx = (base_y + j) * gridRes + (base_x + i);
            let m_int = atomicLoad(&physics_data.mpm_grid[grid_idx].mass);
            if (m_int > 0) {
                let m = f32(m_int) / MPM_FP_SCALE;
                let gvx = f32(atomicLoad(&physics_data.mpm_grid[grid_idx].velX)) / MPM_FP_SCALE / m;
                let gvy = f32(atomicLoad(&physics_data.mpm_grid[grid_idx].velY)) / MPM_FP_SCALE / m;
                new_vx += w * gvx; new_vy += w * gvy;
                let w_inv_dx = w * 4.0 * invDx;
                c00 += w_inv_dx * gvx * (f32(i) - fx);
                c01 += w_inv_dx * gvx * (f32(j) - fy);
                c10 += w_inv_dx * gvy * (f32(i) - fx);
                c11 += w_inv_dx * gvy * (f32(j) - fy);
            }
        }
    }
    var blend = select(1.0, 0.01, pt.type_mat == 1u); // 99% numerycznej lepkosci (PIC) dla ropy
    pt.vel = vec2<f32>(new_vx, new_vy);

    // CFL velocity clamp: never let a particle cross more than ~0.4 cell per substep.
    // A tall free fall + EOS pressure spikes can otherwise rocket particles fast enough
    // that the next P2G scatters them across the grid and the whole sim diverges.
    // Scale the affine velocity field (C) by the same factor to stay consistent.
    let maxV = 0.4 * dx / params.dt;
    let spd = length(pt.vel);
    if (spd > maxV) {
        let velScale = maxV / spd;
        pt.vel = pt.vel * velScale;
        blend = blend * velScale;
    }

    pt.C0 = vec2<f32>(c00 * blend, c01 * blend);
    pt.C1 = vec2<f32>(c10 * blend, c11 * blend);
    pt.pos += pt.vel * params.dt;

    // Bezpośredni twardy "bounce" / zatrzymanie na granicach samej siatki MPM w fazie adwekcji cząstek
    if (pt.pos.x < min_x) {
        pt.pos.x = min_x;
        pt.vel.x = max(0.0, pt.vel.x) * -0.5;
    }
    if (pt.pos.x > max_x) {
        pt.pos.x = max_x;
        pt.vel.x = min(0.0, pt.vel.x) * -0.5;
    }
    if (pt.pos.y < min_y) {
        pt.pos.y = min_y;
        pt.vel.y = max(0.0, pt.vel.y) * -0.5;
    }
    if (pt.pos.y > max_y) {
        pt.pos.y = max_y;
        pt.vel.y = min(0.0, pt.vel.y) * -0.5;
    }

    var minD = 1000.0; var bestN = vec2<f32>(0.0, 1.0);
    for (var i = 0u; i < params.numObstacles; i++) {
        let info = getSDFInfo(pt.pos, obstacles[i]);
        if (info.x < minD) { minD = info.x; bestN = info.yz; }
    }
    let mpmRadius = sqrt(pt.volume);
    if (minD < mpmRadius) {
        pt.pos -= bestN * (minD - mpmRadius); let vn = pt.vel.x * bestN.x + pt.vel.y * bestN.y; if (vn < 0.0) {
            let vtX = pt.vel.x - vn * bestN.x; let vtY = pt.vel.y - vn * bestN.y; let vtNorm = length(vec2<f32>(vtX, vtY));
            pt.vel.x -= vn * bestN.x; pt.vel.y -= vn * bestN.y;
            if (vtNorm > 1e-6) { let scale = max(0.0, 1.0 - (0.5 * abs(vn)) / vtNorm); pt.vel.x = vtX * scale; pt.vel.y = vtY * scale; } else { pt.vel = vec2<f32>(0.0); }
        }
    }
    let f00 = pt.F0.x; let f01 = pt.F0.y; let f10 = pt.F1.x; let f11 = pt.F1.y;
    let c00_dt = c00 * params.dt; let c01_dt = c01 * params.dt; let c10_dt = c10 * params.dt; let c11_dt = c11 * params.dt;
    pt.F0 = vec2<f32>((1.0 + c00_dt) * f00 + c01_dt * f10, (1.0 + c00_dt) * f01 + c01_dt * f11);
    pt.F1 = vec2<f32>(c10_dt * f00 + (1.0 + c11_dt) * f10, c10_dt * f01 + (1.0 + c11_dt) * f11);
    pt.J *= 1.0 + params.dt * (c00 + c11);
    physics_data.mpm_particles[p] = pt;
}