@compute @workgroup_size(64)
fn coupled_collision(@builtin(global_invocation_id) id: vec3<u32>) {
    let p = id.x; if (p >= params.mpm_num_particles) { return; } 
    var mpm = physics_data.mpm_particles[p]; if (mpm.mass <= 0.0) { return; }
    
    let cell = getCellIDClamp(mpm.pos); 
    let mpmRadius = sqrt(mpm.volume);
    
    for (var cy = cell.y - 1; cy <= cell.y + 1; cy++) {
        for (var cx = cell.x - 1; cx <= cell.x + 1; cx++) {
            if (cx < 0 || cy < 0 || cx >= 64 || cy >= 64) { continue; }
            var curr = atomicLoad(&grid[cx + cy * 64i]);
            while (curr >= 0) {
                let xpbdIdx = u32(curr); curr = next_node[xpbdIdx]; 
                let xp = particles[xpbdIdx];
                
                let xp_vel = xp.pos - xp.prev_pos;
                let px0 = xp.pos;
                let px1 = xp.pos + xp_vel;
                
                let vel_sq = dot(xp_vel, xp_vel);
                var cx_pt = px1.x;
                var cy_pt = px1.y;
                
                if (vel_sq > 1e-8) {
                    var tProj = dot(mpm.pos - px0, xp_vel) / vel_sq;
                    tProj = clamp(tProj, 0.0, 1.0);
                    cx_pt = px0.x + tProj * xp_vel.x;
                    cy_pt = px0.y + tProj * xp_vel.y;
                }
                
                let dx = mpm.pos.x - cx_pt; 
                let dy = mpm.pos.y - cy_pt; 
                let distSq = dx * dx + dy * dy;
                let r = xp.radius + mpmRadius;
                
                if (distSq < r * r && distSq > 1e-8) {
                    if (xpbdIdx * 2u + 1u >= 65536u) { continue; }
                    let dist = sqrt(distSq); 
                    let nx = dx / dist; 
                    let ny = dy / dist; 
                    let penetration = r - dist;
                    
                    let xp_vel_sec = xp_vel / params.dt;
                    let rVx = mpm.vel.x - xp_vel_sec.x;
                    let rVy = mpm.vel.y - xp_vel_sec.y;
                    let vn = rVx * nx + rVy * ny;
                    
                    // Reduced stiffness and added damping for softer coupling
                    let stiffness = 400.0;
                    var f = penetration * stiffness;
                    
                    if (vn < 0.0) {
                        f += -vn * stiffness * 0.1;
                    }

                    // Limit the impulse per MPM particle to prevent massive stacked force
                    f = min(f, 10.0);
                    
                    atomicAdd(&physics_data.xpbd_forces[xpbdIdx * 2u], i32(-nx * f * MPM_FP_SCALE));
                    atomicAdd(&physics_data.xpbd_forces[xpbdIdx * 2u + 1u], i32(-ny * f * MPM_FP_SCALE));
                    mpm.vel.x += (nx * f / mpm.mass) * params.dt; 
                    mpm.vel.y += (ny * f / mpm.mass) * params.dt;
                }
            }
        }
    }
    physics_data.mpm_particles[p] = mpm;
}