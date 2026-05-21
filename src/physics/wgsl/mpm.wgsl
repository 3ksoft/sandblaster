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
    atomicStore(&physics_data.mpm_grid[idx].mass, 0u);
    atomicStore(&physics_data.mpm_grid[idx].velX, 0u);
    atomicStore(&physics_data.mpm_grid[idx].velY, 0u);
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

    if (pt.type_mat == 0u || pt.type_mat == 1u || pt.type_mat == 2u || pt.type_mat == 3u) {
        let J_clamp = clamp(pt.J, 0.1, 2.0);
        var pressure = pt.bulkModulus * (pow(J_clamp, -pt.gamma) - 1.0);

        // Ogień (typ 3u) gwałtownie ekspanduje (ujemne ciśnienie wybuchowe)
        if (pt.type_mat == 3u) {
            pressure -= 180.0;
        } else {
            // Płyny: wycinamy sztuczną kohezję. Jeśli ciśnienie jest ujemne,
            // tłumimy je w 99%, żeby płyn nie sklejał się w paski/warstwy.
            if (pressure < 0.0) {
                pressure *= 0.01; 
            }
        }

        pressure = clamp(pressure, -pt.bulkModulus, pt.bulkModulus * 5.0);
        let volDt = params.dt * 4.0 * invDx * invDx * pt.volume;
        stress00 = volDt * pressure;
        stress11 = volDt * pressure;

        // Sztuczna pływalność dla ropy (typ 1u)
        if (pt.type_mat == 1u && pt.J < 1.0) {
            let up_accel = min((1.0 - pt.J) * 150.0, 18.0);
            buoyancy_impulse = up_accel * pt.mass * params.dt;
        }
        // Pływalność dla metanu/gazu (typ 2u) - lekkie unoszenie
        if (pt.type_mat == 2u) {
            buoyancy_impulse = 15.0 * pt.mass * params.dt;
        }
        // Pływalność dla płomieni/dymu (typ 3u) - gwałtowne unoszenie
        if (pt.type_mat == 3u) {
            buoyancy_impulse = 38.0 * pt.mass * params.dt;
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
            atomicAddF32(&physics_data.mpm_grid[grid_idx].mass, m);
            atomicAddF32(&physics_data.mpm_grid[grid_idx].velX, vx);
            atomicAddF32(&physics_data.mpm_grid[grid_idx].velY, vy);
        }
    }
    physics_data.mpm_particles[p] = pt;
}

@compute @workgroup_size(64)
fn mpm_grid_solve(@builtin(global_invocation_id) id: vec3<u32>) {
    let gridRes = i32(params.mpm_gridRes); let idx = i32(id.x); if (idx >= gridRes * gridRes) { return; }
    let m = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[idx].mass));
    if (m > 1e-6) {
        var vx = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[idx].velX)) / m;
        var vy = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[idx].velY)) / m;
        vx *= params.mpm_damping;
        vy *= params.mpm_damping;
        vy += params.gravity.y * params.dt; vx += params.gravity.x * params.dt;
        let domain_offset = params.domainOffset;
        let gx = f32(idx % gridRes) * params.mpm_dx + domain_offset.x;
        let gy = f32(idx / gridRes) * params.mpm_dx + domain_offset.y;
        
        let sdf_info = sample_terrain_sdf(vec2<f32>(gx, gy));
        if (sdf_info.x < 0.05) {
            let n = sdf_info.yz;
            let vn = vx * n.x + vy * n.y;
            if (vn < 0.0) {
                vx -= vn * n.x;
                vy -= vn * n.y;
            }
        }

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
        atomicStore(&physics_data.mpm_grid[idx].velX, bitcast<u32>(vx * m));
        atomicStore(&physics_data.mpm_grid[idx].velY, bitcast<u32>(vy * m));
    } else {
        atomicStore(&physics_data.mpm_grid[idx].velX, 0u);
        atomicStore(&physics_data.mpm_grid[idx].velY, 0u);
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

    // Zabezpieczenie przed ucieczką poza faktyczne krawędzie świata XPBD
    let mpmRadius = sqrt(pt.volume);
    let b_min_x = params.worldBounds.x + mpmRadius;
    let b_max_x = params.worldBounds.z - mpmRadius;
    let b_min_y = params.worldBounds.y + mpmRadius;
    let b_max_y = params.worldBounds.w - mpmRadius;
    
    pt.pos.x = clamp(pt.pos.x, b_min_x, b_max_x);
    pt.pos.y = clamp(pt.pos.y, b_min_y, b_max_y);

    let base_x = clamp(i32((pt.pos.x - domain_offset.x) * invDx - 0.5), 0, gridRes - 3);
    let base_y = clamp(i32((pt.pos.y - domain_offset.y) * invDx - 0.5), 0, gridRes - 3);
    let fx = (pt.pos.x - domain_offset.x) * invDx - f32(base_x);
    let fy = (pt.pos.y - domain_offset.y) * invDx - f32(base_y);
    let wx = array<f32, 3>(0.5 * (1.5 - fx) * (1.5 - fx), 0.75 - (fx - 1.0) * (fx - 1.0), 0.5 * (fx - 0.5) * (fx - 0.5));
    let wy = array<f32, 3>(0.5 * (1.5 - fy) * (1.5 - fy), 0.75 - (fy - 1.0) * (fy - 1.0), 0.5 * (fy - 0.5) * (fy - 0.5));
    var new_vx = 0.0; var new_vy = 0.0; var c00 = 0.0; var c01 = 0.0; var c10 = 0.0; var c11 = 0.0;
    var mass_gathered = 0.0;

    var has_hot_neighbor = false;

    for (var i = 0; i < 3; i++) {
        for (var j = 0; j < 3; j++) {
            let weight = wx[i] * wy[j];
            let grid_idx = (base_y + j) * gridRes + (base_x + i);
            let m = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[grid_idx].mass));
            mass_gathered += weight * m;
            if (m > 1e-6) {
                let gvx = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[grid_idx].velX)) / m;
                let gvy = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[grid_idx].velY)) / m;
                new_vx += weight * gvx; new_vy += weight * gvy;
                let w_inv_dx = weight * 4.0 * invDx;
                c00 += w_inv_dx * gvx * (f32(i) - fx);
                c01 += w_inv_dx * gvx * (f32(j) - fy);
                c10 += w_inv_dx * gvy * (f32(i) - fx);
                c11 += w_inv_dx * gvy * (f32(j) - fy);
                
                // Jeśli sąsiadujący węzeł ma gigantyczny pionowy draft (od ognia), oznaczamy jako gorący
                if (gvy > 25.0) {
                    has_hot_neighbor = true;
                }
            }
        }
    }
    
    // 1. Aktywacja ręczna zapłonu pędzlem (eraseActive == 2u)
    if (params.eraseActive == 2u && pt.type_mat == 2u) {
        let dx_p = pt.pos.x - params.erasePos.x;
        let dy_p = pt.pos.y - params.erasePos.y;
        if (dx_p*dx_p + dy_p*dy_p < params.eraseRadiusSq) {
            pt.type_mat = 3u;     // zamiana w ogień
            pt.color = 0xff6600u; // kolor pomarańczowy płomienia
            pt.vel.y += 15.0;     // podmuch w górę
            pt.volume = 0.02;
        }
    }

    // 2. Fizyczna propagacja ognia przez gorący draft powietrza
    if (has_hot_neighbor && pt.type_mat == 2u) {
        pt.type_mat = 3u;
        pt.color = 0xff6600u;
        pt.vel.y += 8.0;
        pt.volume = 0.02;
    }

    // 3. Cykl życia płomienia i wypalanie w dym
    if (pt.type_mat == 3u) {
        pt.volume += 0.001 * params.dt * 60.0; // ekspansja objętości (wybuch)
        if (pt.volume > 0.08) {
            pt.color = 0x555555u; // zmiana koloru na ciemnoszary dym
            pt.mass -= 0.02 * params.dt * 60.0;     // utrata masy (rozpraszanie)
            if (pt.mass <= 0.0) {
                pt.mass = 0.0;
                pt.volume = 0.0;
            }
        }
    }

    // Precyzyjne wypychanie z globalnego SDF terenu
    let sdf_info = sample_terrain_sdf(pt.pos);
    if (sdf_info.x < 0.0) {
        let n = sdf_info.yz;
        let penetration = -sdf_info.x;
        
        pt.pos += n * penetration * 0.5; 
        
        let vn_s = pt.vel.x * n.x + pt.vel.y * n.y;
        if (vn_s < 0.0) {
            let vtX = pt.vel.x - vn_s * n.x;
            let vtY = pt.vel.y - vn_s * n.y;
            pt.vel = vec2<f32>(vtX * 0.9, vtY * 0.9);
        }
    }

    var blend = select(1.0, 0.01, pt.type_mat == 1u); 
    pt.vel = vec2<f32>(new_vx, new_vy);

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

    if (pt.pos.x < b_min_x) {
        pt.pos.x = b_min_x;
        pt.vel.x = max(0.0, pt.vel.x) * -0.5;
    }
    if (pt.pos.x > b_max_x) {
        pt.pos.x = b_max_x;
        pt.vel.x = min(0.0, pt.vel.x) * -0.5;
    }
    if (pt.pos.y < b_min_y) {
        pt.pos.y = b_min_y;
        pt.vel.y = max(0.0, pt.vel.y) * -0.5;
    }
    if (pt.pos.y > b_max_y) {
        pt.pos.y = b_max_y;
        pt.vel.y = min(0.0, pt.vel.y) * -0.5;
    }

    var minD = 1000.0; var bestN = vec2<f32>(0.0, 1.0);
    for (var i = 0u; i < params.numObstacles; i++) {
        let info = getSDFInfo(pt.pos, obstacles[i]);
        if (info.x < minD) { minD = info.x; bestN = info.yz; }
    }
    if (minD < mpmRadius) {
        // Zmiękczone wypychanie z przeszkód statycznych
        pt.pos -= bestN * (minD - mpmRadius) * 0.15; 
        let vn = pt.vel.x * bestN.x + pt.vel.y * bestN.y; 
        if (vn < 0.0) {
            let vtX = pt.vel.x - vn * bestN.x; 
            let vtY = pt.vel.y - vn * bestN.y; 
            let vtNorm = length(vec2<f32>(vtX, vtY));
            pt.vel.x -= vn * bestN.x; 
            pt.vel.y -= vn * bestN.y;
            if (vtNorm > 1e-6) { 
                let scale = max(0.0, 1.0 - (0.5 * abs(vn)) / vtNorm); 
                pt.vel.x = vtX * scale; 
                pt.vel.y = vtY * scale; 
            } else { 
                pt.vel = vec2<f32>(0.0); 
            }
        }
    }
    
    // Płyny nie mają elastyczności ścinania, resetujemy tensor odkształceń do tożsamości
    if (pt.type_mat <= 3u) {
        pt.F0 = vec2<f32>(1.0, 0.0);
        pt.F1 = vec2<f32>(0.0, 1.0);
        
        // Całkujemy zmianę objętości (J) z dywergencji pola prędkości (trace of C matrix).
        // Zapobiega to efektowi "wrzenia" i dziur, które powstają, gdy liczymy gęstość z mass_gathered.
        let div = c00 + c11;
        pt.J = pt.J * (1.0 + params.dt * div);
        
        // Relaksacja powrotu do naturalnej gęstości TYLKO z rozciągnięcia (J > 1.0).
        // Jeśli płyn jest ściśnięty (J < 1.0), musi trzymać ciśnienie by przeciwdziałać wyporności/grawitacji.
        if (pt.J > 1.0) {
            pt.J = mix(pt.J, 1.0, params.dt * 2.0);
        }
        
        if (pt.type_mat == 3u) { // Ogień
            pt.J = clamp(pt.J, 0.85, 1.15);
        } else { // Woda, Ropa, Gaz
            pt.J = clamp(pt.J, 0.6, 1.5); // Pozwalamy na lekkie, naturalne rozprężanie by płyn zalał luki
        }
    } else {
        // Ciała stałe (elastyczne)
        let f00 = pt.F0.x; let f01 = pt.F0.y; let f10 = pt.F1.x; let f11 = pt.F1.y;
        let u00 = 1.0 + c00 * params.dt;
        let u01 = c01 * params.dt;
        let u10 = c10 * params.dt;
        let u11 = 1.0 + c11 * params.dt;
        
        let new_f00 = u00 * f00 + u01 * f01;
        let new_f01 = u10 * f00 + u11 * f01;
        let new_f10 = u00 * f10 + u01 * f11;
        let new_f11 = u10 * f10 + u11 * f11;
        
        pt.F0 = vec2<f32>(new_f00, new_f01);
        pt.F1 = vec2<f32>(new_f10, new_f11);
        pt.J = new_f00 * new_f11 - new_f10 * new_f01;
    }
    
    physics_data.mpm_particles[p] = pt;
}