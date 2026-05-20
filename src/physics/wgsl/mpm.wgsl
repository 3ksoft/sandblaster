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
    physics_data.mpm_solid[idx] = 1000.0; // signed distance to terrain surface (world units); +large = deep air
}

@compute @workgroup_size(64)
fn mpm_voxelize_edges(@builtin(global_invocation_id) id: vec3<u32>) {
    let cIdx = id.x;
    if (cIdx >= params.numConstraints) { return; }
    let c = constraints[cIdx];
    if (c.idxA < 0 || c.idxB < 0 || ((c.cType_color & 0x100u) == 0u)) { return; }

    let pA = particles[u32(c.idxA)].pos;
    let pB = particles[u32(c.idxB)].pos;

    let gridRes = f32(params.mpm_gridRes);
    let invDx = params.mpm_invDx;
    let domain_offset = params.domainOffset;

    let uvA = (pA - domain_offset) * invDx;
    let uvB = (pB - domain_offset) * invDx;

    let AB = uvB - uvA;
    let lenSq = dot(AB, AB);
    let lenAB = sqrt(max(lenSq, 1e-12));
    // Outward normal from the boundary-edge winding (perp of A->B). All meshes are generated
    // with consistent winding, so this points the same way (toward air) for every boundary
    // edge. We mark a band on the INTERIOR side only, thick enough that water can't punch
    // through to the far side. One-sided keeps the gradient monotonic across the surface, which
    // grid_solve's normal reconstruction and the G2P push-out rely on. The interior depth fills
    // the (otherwise hollow) shell near the surface so fluid can't tunnel.
    // If water collides on the WRONG side of real terrain, flip this normal's sign.
    let tangent = AB / lenAB;
    let nrm = normalize(vec2<f32>(-AB.y, AB.x) + 1e-9);

    const INTERIOR_DEPTH = 6.0; // cells of solid below the surface
    const SURFACE_SLACK = 0.6;  // cells of solid above the surface line
    const CAP = 1.0;            // lateral overshoot past the segment ends

    // Bounding box must cover the interior band (expand by the depth in every direction).
    let margin = INTERIOR_DEPTH + 1.0;
    let startX = clamp(i32(min(uvA.x, uvB.x) - margin), 0, i32(params.mpm_gridRes) - 1);
    let endX   = clamp(i32(max(uvA.x, uvB.x) + margin), 0, i32(params.mpm_gridRes) - 1);
    let startY = clamp(i32(min(uvA.y, uvB.y) - margin), 0, i32(params.mpm_gridRes) - 1);
    let endY   = clamp(i32(max(uvA.y, uvB.y) + margin), 0, i32(params.mpm_gridRes) - 1);

    for (var cy = startY; cy <= endY; cy++) {
        for (var cx = startX; cx <= endX; cx++) {
            let p_cell = vec2<f32>(f32(cx) + 0.5, f32(cy) + 0.5);
            let rel = p_cell - uvA;
            let along = dot(rel, tangent);   // position along the edge, in cells
            let nc = dot(rel, nrm);          // signed perpendicular: >0 air, <0 interior

            if (along >= -CAP && along <= lenAB + CAP && nc <= SURFACE_SLACK && nc >= -INTERIOR_DEPTH) {
                let idx = u32(cy) * params.mpm_gridRes + u32(cx);
                physics_data.mpm_solid[idx] = 0.0; // Mark as solid (interior)
            }
        }
    }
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
        
        // Odpytanie mpm_solid na siatce brzegowej XPBD i realizacja ślizgu po skosach
        let solid_val = physics_data.mpm_solid[idx];
        if (solid_val < 0.5) {
            var n = vec2<f32>(0.0, 1.0);
            let s_left  = select(1.0, physics_data.mpm_solid[idx - 1], (idx % gridRes) > 0);
            let s_right = select(1.0, physics_data.mpm_solid[idx + 1], (idx % gridRes) < gridRes - 1);
            let s_down  = select(1.0, physics_data.mpm_solid[idx - gridRes], (idx / gridRes) > 0);
            let s_up    = select(1.0, physics_data.mpm_solid[idx + gridRes], (idx / gridRes) < gridRes - 1);
            n = normalize(vec2<f32>(s_right - s_left, s_up - s_down) + 1e-5);
            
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

    // Szczelne wypychanie cząstki MPM na granicach mpm_solid we współrzędnych Lagrangian
    let gx_cell = clamp(i32((pt.pos.x - domain_offset.x) * invDx), 0, gridRes - 1);
    let gy_cell = clamp(i32((pt.pos.y - domain_offset.y) * invDx), 0, gridRes - 1);
    let solid_idx = u32(gy_cell) * u32(gridRes) + u32(gx_cell);
    if (physics_data.mpm_solid[solid_idx] < 0.5) {
        var best_dir = vec2<f32>(0.0, 1.0);
        var max_val = 0.0;
        for (var dy_s = -1; dy_s <= 1; dy_s++) {
            for (var dx_s = -1; dx_s <= 1; dx_s++) {
                let cx = clamp(gx_cell + dx_s, 0, gridRes - 1);
                let cy = clamp(gy_cell + dy_s, 0, gridRes - 1);
                let s_val = physics_data.mpm_solid[u32(cy) * u32(gridRes) + u32(cx)];
                if (s_val > max_val) {
                    max_val = s_val;
                    best_dir = normalize(vec2<f32>(f32(dx_s), f32(dy_s)) + 1e-5);
                }
            }
        }
        pt.pos += best_dir * dx * 0.5; // wypchnięcie z twardej granicy siatki
        let vn_s = pt.vel.x * best_dir.x + pt.vel.y * best_dir.y;
        if (vn_s < 0.0) {
            pt.vel -= vn_s * best_dir; // zerowanie składowej prędkości wnikającej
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
    
    // Płyny (typ <= 3u) nie mają elastyczności ścinania (shear elasticity).
    // Aby uniknąć nieskończonej akumulacji napięć obrotowych i dryfu energii,
    // resetujemy F do macierzy jednostkowej, a J całkujemy wyłącznie z dywergencji.
    if (pt.type_mat <= 3u) {
        pt.F0 = vec2<f32>(1.0, 0.0);
        pt.F1 = vec2<f32>(0.0, 1.0);
        if (pt.type_mat <= 2u) {
            // Ciecze i gaz (woda/ropa/metan): ciśnienie z FAKTYCZNEJ gęstości odczytanej z
            // gridu (f32), a nie z całkowanej dywergencji. Całkowane J≈1 nie ma odniesienia do
            // gęstości, więc płyn rozłazi się w monowarstwę (woda na dnie, gaz pod sufitem).
            // Tu J = rho0/rho z rho0 = masa/volume; ucięte do ≤1 = brak kohezji (swobodna
            // powierzchnia / swobodna ekspansja gazu). Wyporność gazu liczona osobno w P2G.
            let rho = mass_gathered * invDx * invDx;            // masa/pole_komórki
            let rho0 = pt.mass / max(pt.volume, 1e-8);
            pt.J = clamp(rho0 / max(rho, 1e-8), 0.6, 1.0);
        } else {
            // Ogień (typ 3u): ekspansja wybuchowa zależy od całkowanej dywergencji — zostawiamy.
            pt.J *= 1.0 + params.dt * (c00 + c11);
            pt.J = clamp(pt.J, 0.85, 1.15);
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