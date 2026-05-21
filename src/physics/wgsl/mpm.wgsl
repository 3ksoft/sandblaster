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
    atomicStore(&physics_data.mpm_grid[idx].mass_liquid, 0u);
    atomicStore(&physics_data.mpm_grid[idx].velX_liquid, 0u);
    atomicStore(&physics_data.mpm_grid[idx].velY_liquid, 0u);
    atomicStore(&physics_data.mpm_grid[idx].mass_gas, 0u);
    atomicStore(&physics_data.mpm_grid[idx].velX_gas, 0u);
    atomicStore(&physics_data.mpm_grid[idx].velY_gas, 0u);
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

        // Ogień (typ 3u) gwałtownie ekspanduje (dodatnie ciśnienie wybuchowe)
        if (pt.type_mat == 3u) {
            pressure += params.flameExpansion;
        } else {
            // Płyny: wycinamy sztuczną kohezję. Jeśli ciśnienie jest ujemne,
            // tłumimy je w 99%, żeby płyn nie sklejał się w paski/warstwy.
            if (pressure < 0.0) {
                pressure *= 0.01; 
            }
        }

        var max_p_multiplier = 5.0;
        if (pt.type_mat == 2u || pt.type_mat == 3u) {
            max_p_multiplier = 30.0;
        }
        pressure = clamp(pressure, -pt.bulkModulus, pt.bulkModulus * max_p_multiplier);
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
            buoyancy_impulse = params.buoyancyMethane * pt.mass * params.dt;
        }
        // Pływalność dla płomieni/dymu (typ 3u) - gwałtowne unoszenie
        if (pt.type_mat == 3u) {
            buoyancy_impulse = params.buoyancyFlame * pt.mass * params.dt;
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
            
            let is_gas = (pt.type_mat == 2u || pt.type_mat == 3u);
            if (is_gas) {
                atomicAddF32(&physics_data.mpm_grid[grid_idx].mass_gas, m);
                atomicAddF32(&physics_data.mpm_grid[grid_idx].velX_gas, vx);
                atomicAddF32(&physics_data.mpm_grid[grid_idx].velY_gas, vy);
            } else {
                atomicAddF32(&physics_data.mpm_grid[grid_idx].mass_liquid, m);
                atomicAddF32(&physics_data.mpm_grid[grid_idx].velX_liquid, vx);
                atomicAddF32(&physics_data.mpm_grid[grid_idx].velY_liquid, vy);
            }
        }
    }
    physics_data.mpm_particles[p] = pt;
}

@compute @workgroup_size(64)
fn mpm_grid_solve(@builtin(global_invocation_id) id: vec3<u32>) {
    let gridRes = i32(params.mpm_gridRes); let idx = i32(id.x); if (idx >= gridRes * gridRes) { return; }
    let m_liq = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[idx].mass_liquid));
    let m_gas = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[idx].mass_gas));

    var vx_liq = 0.0; var vy_liq = 0.0;
    var vx_gas = 0.0; var vy_gas = 0.0;

    if (m_liq > 1e-6) {
        vx_liq = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[idx].velX_liquid)) / m_liq;
        vy_liq = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[idx].velY_liquid)) / m_liq;
        vx_liq *= params.mpm_damping; vy_liq *= params.mpm_damping;
        vx_liq += params.gravity.x * params.dt; vy_liq += params.gravity.y * params.dt;
    }
    if (m_gas > 1e-6) {
        vx_gas = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[idx].velX_gas)) / m_gas;
        vy_gas = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[idx].velY_gas)) / m_gas;
        vx_gas *= params.mpm_damping; vy_gas *= params.mpm_damping;
        vx_gas += params.gravity.x * params.dt; vy_gas += params.gravity.y * params.dt;
    }

    // Multi-Phase Drag Coupling (Wymiana pędu)
    if (m_liq > 1e-6 && m_gas > 1e-6) {
        let drag_coeff = min(params.mpmDrag * params.dt, 1.0); 
        let v_rel_x = vx_gas - vx_liq;
        let v_rel_y = vy_gas - vy_liq;
        let drag_x = v_rel_x * drag_coeff;
        let drag_y = v_rel_y * drag_coeff;

        let total_mass = m_liq + m_gas;
        let liq_ratio = m_gas / total_mass;
        let gas_ratio = m_liq / total_mass;

        vx_liq += drag_x * liq_ratio;
        vy_liq += drag_y * liq_ratio;
        vx_gas -= drag_x * gas_ratio;
        vy_gas -= drag_y * gas_ratio;
    }

    let domain_offset = params.domainOffset;
    let gx = f32(idx % gridRes) * params.mpm_dx + domain_offset.x;
    let gy = f32(idx / gridRes) * params.mpm_dx + domain_offset.y;
    
    let sdf_info = sample_terrain_sdf(vec2<f32>(gx, gy));
    var minD = 1000.0; var bestN = vec2<f32>(0.0, 1.0);
    for (var i = 0u; i < params.numObstacles; i++) {
        let info = getSDFInfo(vec2<f32>(gx, gy), obstacles[i]);
        if (info.x < minD) { minD = info.x; bestN = info.yz; }
    }

    if (m_liq > 1e-6) {
        if (sdf_info.x < 0.05) {
            let n = sdf_info.yz; let vn = vx_liq * n.x + vy_liq * n.y;
            if (vn < 0.0) { vx_liq -= vn * n.x; vy_liq -= vn * n.y; }
        }
        if (minD <= 0.0) {
            let vn = vx_liq * bestN.x + vy_liq * bestN.y; if (vn < 0.0) {
                let vtX = vx_liq - vn * bestN.x; let vtY = vy_liq - vn * bestN.y; let vtNorm = length(vec2<f32>(vtX, vtY));
                vx_liq -= vn * bestN.x; vy_liq -= vn * bestN.y;
                if (vtNorm > 1e-6) {
                    let scale = max(0.0, 1.0 - (0.5 * abs(vn)) / vtNorm);
                    vx_liq = vtX * scale; vy_liq = vtY * scale;
                } else { vx_liq = 0.0; vy_liq = 0.0; }
            }
        }
        atomicStore(&physics_data.mpm_grid[idx].velX_liquid, bitcast<u32>(vx_liq * m_liq));
        atomicStore(&physics_data.mpm_grid[idx].velY_liquid, bitcast<u32>(vy_liq * m_liq));
    } else {
        atomicStore(&physics_data.mpm_grid[idx].velX_liquid, 0u);
        atomicStore(&physics_data.mpm_grid[idx].velY_liquid, 0u);
    }

    if (m_gas > 1e-6) {
        if (sdf_info.x < 0.05) {
            let n = sdf_info.yz; let vn = vx_gas * n.x + vy_gas * n.y;
            if (vn < 0.0) { vx_gas -= vn * n.x; vy_gas -= vn * n.y; }
        }
        if (minD <= 0.0) {
            let vn = vx_gas * bestN.x + vy_gas * bestN.y; if (vn < 0.0) {
                let vtX = vx_gas - vn * bestN.x; let vtY = vy_gas - vn * bestN.y; let vtNorm = length(vec2<f32>(vtX, vtY));
                vx_gas -= vn * bestN.x; vy_gas -= vn * bestN.y;
                if (vtNorm > 1e-6) {
                    let scale = max(0.0, 1.0 - (0.5 * abs(vn)) / vtNorm);
                    vx_gas = vtX * scale; vy_gas = vtY * scale;
                } else { vx_gas = 0.0; vy_gas = 0.0; }
            }
        }
        atomicStore(&physics_data.mpm_grid[idx].velX_gas, bitcast<u32>(vx_gas * m_gas));
        atomicStore(&physics_data.mpm_grid[idx].velY_gas, bitcast<u32>(vy_gas * m_gas));
    } else {
        atomicStore(&physics_data.mpm_grid[idx].velX_gas, 0u);
        atomicStore(&physics_data.mpm_grid[idx].velY_gas, 0u);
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
            let is_gas = (pt.type_mat == 2u || pt.type_mat == 3u);
            var m = 0.0; var gvx = 0.0; var gvy = 0.0;
            
            if (is_gas) {
                m = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[grid_idx].mass_gas));
                if (m > 1e-6) {
                    gvx = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[grid_idx].velX_gas)) / m;
                    gvy = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[grid_idx].velY_gas)) / m;
                }
            } else {
                m = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[grid_idx].mass_liquid));
                if (m > 1e-6) {
                    gvx = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[grid_idx].velX_liquid)) / m;
                    gvy = bitcast<f32>(atomicLoad(&physics_data.mpm_grid[grid_idx].velY_liquid)) / m;
                }
            }
            
            mass_gathered += weight * m;
            if (m > 1e-6) {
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
        if (pt.volume > params.flameBurnout) {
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
            pt.J = clamp(pt.J, 0.2, 1.5);
        } else if (pt.type_mat == 2u) { // Gaz
            pt.J = clamp(pt.J, 0.1, 1.5);
        } else { // Woda, Ropa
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