
@compute @workgroup_size(64)
fn processCommands(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x; if (i >= params.num_commands) { return; } let cmd = commands[i];
    if (cmd.cmdType == 1u) {
        particles[cmd.index].pos = cmd.d0.xy; particles[cmd.index].prev_pos = cmd.d0.zw;
        particles[cmd.index].mass = cmd.d1.x; particles[cmd.index].friction = cmd.d1.y;
        particles[cmd.index].radius = cmd.d1.z; particles[cmd.index].object_data = bitcast<u32>(cmd.d1.w);
    } else if (cmd.cmdType == 2u) {
        particles[cmd.index].pos = cmd.d0.xy; particles[cmd.index].prev_pos = cmd.d0.zw;
    } else if (cmd.cmdType == 3u) {
        constraints[cmd.index].idx_a = i32(cmd.d0.x); constraints[cmd.index].idx_b = i32(cmd.d0.y);
        constraints[cmd.index].idx_c = i32(cmd.d0.z); constraints[cmd.index].c_type_color = bitcast<u32>(cmd.d0.w);
        constraints[cmd.index].rest_value = cmd.d1.x; constraints[cmd.index].compliance = cmd.d1.y;
        constraints[cmd.index].extra = cmd.d1.zw; constraints[cmd.index].lambda = 0.0;
        constraints[cmd.index].break_threshold = bitcast<f32>(cmd.pad0);
    } else if (cmd.cmdType == 4u) {
        particles[cmd.index].mass = 0.0;
        particles[cmd.index].object_data = 0u;
    } else if (cmd.cmdType == 5u) {
        constraints[cmd.index].idx_a = -1;
    } else if (cmd.cmdType == 6u) {
        obstacles[cmd.index].pos = cmd.d0.xy; obstacles[cmd.index].rotation = cmd.d0.z;
        obstacles[cmd.index].object_data = bitcast<u32>(cmd.d0.w); obstacles[cmd.index].params = cmd.d1;
    } else if (cmd.cmdType == 7u) {
        particles[cmd.index].prev_pos -= cmd.d0.xy;
    } else if (cmd.cmdType == 9u) {
        constraints[cmd.index].extra = cmd.d0.xy; constraints[cmd.index].lambda = 0.0;
    } else if (cmd.cmdType == 8u) {
        var mpm: MpmParticle;
        mpm.pos = cmd.d0.xy;
        mpm.mass = cmd.d0.z;
        mpm.bulk_modulus = cmd.d0.w;
        mpm.gamma = cmd.d1.x;
        mpm.volume = cmd.d1.y;
        mpm.type_mat = bitcast<u32>(cmd.d1.z);
        mpm.color = bitcast<u32>(cmd.d1.w);
        mpm.vel = vec2<f32>(0.0);
        mpm.j = 1.0;
        mpm.f0 = vec2<f32>(1.0, 0.0);
        mpm.f1 = vec2<f32>(0.0, 1.0);
        mpm.c0 = vec2<f32>(0.0, 0.0);
        mpm.c1 = vec2<f32>(0.0, 0.0);
        physics_data.mpm_particles[cmd.index] = mpm;
    }
}

@compute @workgroup_size(64)
fn processQueries(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x; if (i >= params.num_queries) { return; }
    let q = queries[i]; 
    var res = QueryResult(0u, 1000000.0, -1, 0u, vec2<f32>(0.0), vec2<f32>(0.0), 0u, array<i32, 16>(), 0u);

    if (q.q_type == 4u) {
        let p = particles[q.mask];
        res.count = 1u; res.hit_idx = i32(q.mask); res.hit_pos = p.pos;
    } else if (q.q_type == 2u) {
        let rSq = q.dir_or_radius.x * q.dir_or_radius.x;
        for(var j=0u; j<arrayLength(&particles); j++) {
            let p = particles[j];
            if (p.mass <= 0.0 || (q.mask != 0xFFFFFFFFu && (p.object_data & q.mask) == 0u)) { continue; }
            let dx = p.pos.x - q.origin.x; let dy = p.pos.y - q.origin.y;
            if (dx*dx + dy*dy <= rSq) {
                if (res.count < 16u) { res.hits[res.count] = i32(j); }
                res.count++;
            }
        }
    } else if (q.q_type == 3u) {
        var minT = q.max_dist;
        for(var j=0u; j<arrayLength(&particles); j++) {
            let p = particles[j];
            if (p.mass <= 0.0 || (q.mask != 0xFFFFFFFFu && (p.object_data & q.mask) == 0u)) { continue; }
            let ocx = q.origin.x - p.pos.x; let ocy = q.origin.y - p.pos.y;
            let b = ocx * q.dir_or_radius.x + ocy * q.dir_or_radius.y;
            let c = ocx*ocx + ocy*ocy - p.radius * p.radius;
            let d = b*b - c;
            if (d > 0.0) {
                let t = -b - sqrt(d);
                if (t > 0.0 && t < minT) {
                    minT = t;
                    res.hit_idx = i32(j);
                    res.distance = t;
                    res.hit_pos = q.origin + q.dir_or_radius * t;
                    res.hit_normal = normalize(res.hit_pos - p.pos);
                    res.count = 1u;
                }
            }
        }
    } else if (q.q_type == 5u) {
        for(var j=0u; j<params.num_obstacles; j++) {
            let obs = obstacles[j];
            if (q.mask != 0xFFFFFFFFu && (obs.object_data & q.mask) == 0u) { continue; }
            let info = getSDFInfo(q.origin, obs);
            if (info.x <= q.dir_or_radius.x) {
                if (res.count < 16u) { res.hits[res.count] = i32(j); }
                res.count++;
            }
        }
    } else if (q.q_type == 6u) {
        var t = 0.0;
        var hit = false;
        for(var step=0; step<100; step++) {
            let p = q.origin + q.dir_or_radius * t;
            var minD = 10000.0;
            var minIdx = -1;
            var minN = vec2<f32>(0.0);
            for(var j=0u; j<params.num_obstacles; j++) {
                let obs = obstacles[j];
                if (q.mask != 0xFFFFFFFFu && (obs.object_data & q.mask) == 0u) { continue; }
                let info = getSDFInfo(p, obs);
                if (info.x < minD) {
                    minD = info.x;
                    minIdx = i32(j);
                    minN = info.yz;
                }
            }
            if (minD < 0.001) {
                hit = true;
                res.count = 1u;
                res.hit_idx = minIdx;
                res.distance = t;
                res.hit_pos = p;
                res.hit_normal = minN;
                break;
            }
            t += minD;
            if (t > q.max_dist) { break; }
        }
    } else if (q.q_type == 7u) {
        let rSq = q.dir_or_radius.x * q.dir_or_radius.x;
        for(var j=0u; j<params.mpm_num_particles; j++) {
            let p = physics_data.mpm_particles[j];
            if (p.mass <= 0.0) { continue; }
            let dx = p.pos.x - q.origin.x; let dy = p.pos.y - q.origin.y;
            if (dx*dx + dy*dy <= rSq) {
                if (res.count < 16u) { res.hits[res.count] = i32(j); }
                res.count++;
            }
        }
    } else if (q.q_type == 8u) {
        var minT = q.max_dist;
        for(var j=0u; j<params.mpm_num_particles; j++) {
            let p = physics_data.mpm_particles[j];
            if (p.mass <= 0.0) { continue; }
            let r = sqrt(p.volume);
            let ocx = q.origin.x - p.pos.x; let ocy = q.origin.y - p.pos.y;
            let b = ocx * q.dir_or_radius.x + ocy * q.dir_or_radius.y;
            let c = ocx*ocx + ocy*ocy - r * r;
            let d = b*b - c;
            if (d > 0.0) {
                let t = -b - sqrt(d);
                if (t > 0.0 && t < minT) {
                    minT = t;
                    res.hit_idx = i32(j);
                    res.distance = t;
                    res.hit_pos = q.origin + q.dir_or_radius * t;
                    res.hit_normal = normalize(res.hit_pos - p.pos);
                    res.count = 1u;
                }
            }
        }
    }
    
    queryResults[i] = res;
}
