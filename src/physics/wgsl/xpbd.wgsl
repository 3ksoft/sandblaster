@compute @workgroup_size(64)
fn clearLambdas(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x; if (i >= arrayLength(&constraints)) { return; }
    constraints[i].lambda = 0.0;
}

@compute @workgroup_size(64)
fn clearGrid(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x < 4096u) { atomicStore(&grid[id.x], -1); }
}

@compute @workgroup_size(64)
fn buildGrid(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x; if (i >= arrayLength(&particles)) { return; }
    let cell = getCellIDClamp(particles[i].pos).x + getCellIDClamp(particles[i].pos).y * 64i;
    if (particles[i].mass > 0.0) { next_node[i] = atomicExchange(&grid[cell], i32(i)); }
}

@compute @workgroup_size(64)
fn buildGridSnap(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x; if (i >= arrayLength(&particlesSnap)) { return; }
    let cell = getCellIDClamp(particlesSnap[i].pos).x + getCellIDClamp(particlesSnap[i].pos).y * 64i;
    if (particlesSnap[i].mass > 0.0) { next_node[i] = atomicExchange(&grid[cell], i32(i)); }
}

@compute @workgroup_size(64)
fn integrate(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x; if (i >= arrayLength(&particles)) { return; }
    let w = getInvMass(i);
    if (i * 2u + 1u >= 65536u) { return; }
    if (w <= 0.0) {
        particles[i].prevPos = particles[i].pos;
        atomicStore(&physics_data.xpbd_forces[i * 2u], 0);
        atomicStore(&physics_data.xpbd_forces[i * 2u + 1u], 0);
        return;
    }
    var fx = f32(atomicExchange(&physics_data.xpbd_forces[i * 2u], 0)) / MPM_FP_SCALE;
    var fy = f32(atomicExchange(&physics_data.xpbd_forces[i * 2u + 1u], 0)) / MPM_FP_SCALE;
    
    // Cap external forces to prevent extreme acceleration from multiple collisions
    let max_f = 50.0;
    fx = clamp(fx, -max_f, max_f);
    fy = clamp(fy, -max_f, max_f);
    let temp = particles[i].pos;
    // Velocity damping helps prevent energy explosions in XPBD
    let vel = (particles[i].pos - particles[i].prevPos) * params.globalDamping;
    particles[i].pos += vel + (params.gravity + vec2<f32>(fx, fy) * w) * params.dt * params.dt;
    particles[i].prevPos = temp;
}

@compute @workgroup_size(64)
fn solveConstraints(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x; if (i >= arrayLength(&constraints)) { return; }
    let c = constraints[i];
    if (c.idxA < 0 || (c.cType_color >> 16u) != params.phase) { return; }

    let ia = u32(c.idxA);
    let wA = getInvMass(ia);
    if (wA <= 0.0) { return; }

    let cType = c.cType_color & 0xFFu;
    let alpha = c.compliance / (params.dt * params.dt);

    if (cType == 1u) {
        // Bending (Angle)
        if (c.idxB < 0 || c.idxC < 0) { return; }
        let ib = u32(c.idxB); let ic = u32(c.idxC);
        let wB = getInvMass(ib); let wC = getInvMass(ic);
        
        let dx0 = particles[ia].pos.x - particles[ib].pos.x;
        let dy0 = particles[ia].pos.y - particles[ib].pos.y;
        let dx1 = particles[ic].pos.x - particles[ib].pos.x;
        let dy1 = particles[ic].pos.y - particles[ib].pos.y;
        
        let len0Sq = dx0*dx0 + dy0*dy0;
        let len1Sq = dx1*dx1 + dy1*dy1;
        if (len0Sq < 1e-12 || len1Sq < 1e-12) { return; }
        
        let dot_val = dx0*dx1 + dy0*dy1;
        let cross_val = dx0*dy1 - dy0*dx1;
        let angle = atan2(cross_val, dot_val);
        
        var diff = angle - c.restValue;
        let PI = 3.14159265359;
        while (diff > PI) { diff -= 2.0 * PI; }
        while (diff < -PI) { diff += 2.0 * PI; }
        
        let wSumAngles = wA + wB + wC;
        if (wSumAngles < 1e-12) { return; }
        
        let g_ix = dy0 / len0Sq; let g_iy = -dx0 / len0Sq;
        let g_kx = -dy1 / len1Sq; let g_ky = dx1 / len1Sq;
        let g_jx = -g_ix - g_kx; let g_jy = -g_iy - g_ky;
        
        let sumGradW = wA * (g_ix*g_ix + g_iy*g_iy) + wC * (g_kx*g_kx + g_ky*g_ky) + wB * (g_jx*g_jx + g_jy*g_jy);
        if (sumGradW < 1e-12) { return; }
        
        let dLambda = (-diff - alpha * c.lambda) / (sumGradW + alpha);
        constraints[i].lambda += dLambda;
        
        particles[ia].pos.x += wA * dLambda * g_ix; particles[ia].pos.y += wA * dLambda * g_iy;
        particles[ic].pos.x += wC * dLambda * g_kx; particles[ic].pos.y += wC * dLambda * g_ky;
        particles[ib].pos.x += wB * dLambda * g_jx; particles[ib].pos.y += wB * dLambda * g_jy;
        
        if (c.breakThreshold > 0.0 && abs(diff) > c.breakThreshold) {
            constraints[i].idxA = -1;
        }
    } else if (cType == 2u) {
        // Area (Triangle Volume)
        if (c.idxB < 0 || c.idxC < 0) { return; }
        let ib = u32(c.idxB); let ic = u32(c.idxC);
        let wB = getInvMass(ib); let wC = getInvMass(ic);
        
        let pA = particles[ia].pos; let pB = particles[ib].pos; let pC = particles[ic].pos;
        let currentArea = 0.5 * ((pB.x - pA.x)*(pC.y - pA.y) - (pB.y - pA.y)*(pC.x - pA.x));
        let C_val = currentArea - c.restValue;
        
        let gradA = vec2<f32>(0.5 * (pB.y - pC.y), 0.5 * (pC.x - pB.x));
        let gradB = vec2<f32>(0.5 * (pC.y - pA.y), 0.5 * (pA.x - pC.x));
        let gradC = vec2<f32>(0.5 * (pA.y - pB.y), 0.5 * (pB.x - pA.x));
        
        let sumGradW = wA * dot(gradA, gradA) + wB * dot(gradB, gradB) + wC * dot(gradC, gradC);
        if (sumGradW < 1e-12) { return; }
        
        let dLambda = (-C_val - alpha * c.lambda) / (sumGradW + alpha);
        constraints[i].lambda += dLambda;
        
        particles[ia].pos += wA * dLambda * gradA;
        particles[ib].pos += wB * dLambda * gradB;
        particles[ic].pos += wC * dLambda * gradC;

        if (c.breakThreshold > 0.0 && abs(C_val) > c.breakThreshold) {
            constraints[i].idxA = -1;
        }
    } else {
        // Distance (0), Anchor (3), Inequality (4)
        let xa = particles[ia].pos;
        var xb: vec2<f32>; var wB: f32 = 0.0;
        if (cType == 3u) {
            xb = c.extra;
        } else {
            if (c.idxB < 0) { return; }
            xb = particles[u32(c.idxB)].pos;
            wB = getInvMass(u32(c.idxB));
        }
        let d = xa - xb; let dist = length(d);
        if (dist < 1e-6) { return; }
        let n = d / dist;
        let C_val = dist - c.restValue;
        
        if (cType == 4u && C_val < 0.0) { return; }
        let wSum = wA + wB;
        if (wSum + alpha <= 0.0) { return; }
        
        let dLambda = (-C_val - alpha * c.lambda) / (wSum + alpha);
        constraints[i].lambda += dLambda;
        
        particles[ia].pos += n * (dLambda * wA);
        if (cType != 3u && c.idxB >= 0) { particles[u32(c.idxB)].pos -= n * (dLambda * wB); }
        
        if (cType == 0u && c.breakThreshold > 0.0 && abs(C_val) > c.breakThreshold) {
            constraints[i].idxA = -1;
        }
    }
}

@compute @workgroup_size(64)
fn solveCollisions(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x; if (i >= arrayLength(&particles)) { return; }
    var p = particles[i]; if (getInvMass(i) <= 0.0) { return; }
    for (var j = 0u; j < params.numObstacles; j++) {
        let obs = obstacles[j];
        
        // Fast AABB check
        let type_id = obs.object_data & 0xFFu;
        var max_r = obs.params.x;
        if (type_id == 1u || type_id == 2u || type_id == 3u) {
            max_r = max(obs.params.x, obs.params.y) + obs.params.z; 
        }
        max_r = max_r * 1.5 + p.radius; // Padding for rotation
        
        let dx = abs(p.pos.x - obs.pos.x);
        let dy = abs(p.pos.y - obs.pos.y);
        if (dx > max_r || dy > max_r) { continue; }

        let info = getSDFInfo(p.pos, obs);
        if (info.x < p.radius) {
            let n = info.yz;
            let depth = p.radius - info.x;
            
            // 1. Position correction (solve penetration)
            // Clamping depth correction per iteration prevents 'teleportation' explosions
            p.pos += n * depth;
            
            // 2. Coulomb Friction (Force proportional to normal pressure/depth)
            let dp = p.pos - p.prevPos;
            let dp_n = dot(dp, n);
            let dp_t = dp - dp_n * n;
            let dp_t_len = length(dp_t);
            
            if (dp_t_len > 1e-6) {
                let friction_max = p.friction * depth;
                // Relax friction correction across loop iterations to prevent torque-pumping oscillations
                let relaxation = 0.25;
                
                if (dp_t_len < friction_max) {
                    // Static friction
                    p.pos -= dp_t * relaxation; 
                } else {
                    // Kinetic friction
                    p.pos -= (dp_t / dp_t_len) * friction_max * relaxation; 
                }
            }

            // 3. Normal Velocity Correction (Inelastic collision)
            // Re-calculate velocity after friction adjustment
            let new_vel = p.pos - p.prevPos;
            let vn = dot(new_vel, n);
            if (vn < 0.0) {
                // Remove velocity component directed into the wall
                p.prevPos += n * vn;
            }
        }
    }
    particles[i].pos = p.pos;
}

@compute @workgroup_size(64)
fn solveParticleCollisions(@builtin(global_invocation_id) id: vec3<u32>) {
    if (params.enableParticleCollisions == 0u) { return; }
    let i = id.x; if (i >= arrayLength(&particles)) { return; }
    let pi = particlesSnap[i]; 
    if (pi.mass <= 0.0) { return; }
    
    var pos = pi.pos;
    var prevPos = particles[i].prevPos;
    let invMass_i = 1.0 / pi.mass;
    let cell = getCellIDClamp(pos);
    for (var cy = -1; cy <= 1; cy++) {
        for (var cx = -1; cx <= 1; cx++) {
            let ncell = (cell.x + cx) + (cell.y + cy) * 64i;
            if (ncell < 0 || ncell >= 4096i) { continue; }
            var curr = atomicLoad(&grid[ncell]);
            while (curr >= 0) {
                let j = u32(curr); curr = next_node[j];
                if (i == j) { continue; }
                let pj = particlesSnap[j];
                let delta = pos - pj.pos;
                let dist = length(delta);
                let minDist = pi.radius + pj.radius;

                if (dist < minDist) {
                    let invMass_j = select(1.0 / pj.mass, 0.0, pj.mass <= 0.0);
                    let wSum = invMass_i + invMass_j;
                    if (wSum > 0.0) {
                        let n = select(delta / dist, vec2<f32>(0.0, 1.0), dist < 1e-5);
                        let penetration = minDist - dist;
                        let p = min(penetration, pi.radius);
                        pos += n * (p * (invMass_i / wSum) * 0.5);
                        // Remove inward normal velocity (inelastic collision)
                        let vn = dot(pos - prevPos, n);
                        if (vn < 0.0) { prevPos += n * vn; }
                    }
                }
            }
        }
    }
}

@compute @workgroup_size(64)
fn solveEdgeCollisions(@builtin(global_invocation_id) id: vec3<u32>) {
    if (params.enableEdgeCollisions == 0u) { return; }
    let i = id.x; if (i >= arrayLength(&particles)) { return; }
    var p = particles[i];
    if (p.mass <= 0.0) { return; }

    for (var ci = 0u; ci < params.numConstraints; ci++) {
        let c = constraints[ci];
        if ((c.cType_color & 0x100u) == 0u) { continue; }
        if (c.idxA < 0 || c.idxB < 0) { continue; }

        let ia = u32(c.idxA);
        let ib = u32(c.idxB);
        if (ia == i || ib == i) { continue; }

        let A = particlesSnap[ia].pos;
        let B = particlesSnap[ib].pos;
        let AB = B - A;
        let len_sq = dot(AB, AB);
        if (len_sq < 1e-10) { continue; }

        let t = clamp(dot(p.pos - A, AB) / len_sq, 0.0, 1.0);
        let closest = A + t * AB;
        let delta = p.pos - closest;
        let dist = length(delta);
        let depth = p.radius - dist;

        if (depth > 0.0) {
            let n = select(delta / dist, vec2<f32>(0.0, 1.0), dist < 1e-6);
            p.pos += n * min(depth, p.radius * 0.5);
        }
    }
    particles[i].pos = p.pos;
    particles[i].prevPos = p.prevPos;
}
