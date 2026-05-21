// Query mask semantics: in v1, particle.object_data was a u32 catch-all. In v2,
// ParticleFlags packs into a single byte; material_type (5 bits) is the natural
// per-particle category. With default mask=0xFFFFFFFF the match still selects
// everything; explicit masks must encode in low bits. If richer tagging is
// needed later, add a `tag: u32` field to Particle.
@compute @workgroup_size(64)
fn processQueries(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x; if (i >= params.numQueries) { return; }
    let q = queries[i];
    var res = QueryResult(vec2<f32>(0.0), vec2<f32>(0.0), 0u, 1000000.0, -1, 0u, array<i32, 16>());

    if (q.qType == 4u) {
        let p = particles[q.mask];
        res.count = 1u; res.hitIdx = i32(q.mask); res.hitPos = p.pos;
    } else if (q.qType == 2u) {
        let rSq = q.dir_or_radius.x * q.dir_or_radius.x;
        for(var j=0u; j<arrayLength(&particles); j++) {
            let p = particles[j];
            let pflags = unpack_particle_flags(p.flags);
            if (p.mass <= 0.0 || (q.mask != 0xFFFFFFFFu && (pflags.material_type & q.mask) == 0u)) { continue; }
            let dx = p.pos.x - q.origin.x; let dy = p.pos.y - q.origin.y;
            if (dx*dx + dy*dy <= rSq) {
                if (res.count < 16u) { res.hits[res.count] = i32(j); }
                res.count++;
            }
        }
    } else if (q.qType == 3u) {
        var minT = q.maxDist;
        for(var j=0u; j<arrayLength(&particles); j++) {
            let p = particles[j];
            let pflags = unpack_particle_flags(p.flags);
            if (p.mass <= 0.0 || (q.mask != 0xFFFFFFFFu && (pflags.material_type & q.mask) == 0u)) { continue; }
            let ocx = q.origin.x - p.pos.x; let ocy = q.origin.y - p.pos.y;
            let b = ocx * q.dir_or_radius.x + ocy * q.dir_or_radius.y;
            let c = ocx*ocx + ocy*ocy - p.radius * p.radius;
            let d = b*b - c;
            if (d > 0.0) {
                let t = -b - sqrt(d);
                if (t > 0.0 && t < minT) {
                    minT = t;
                    res.hitIdx = i32(j);
                    res.distance = t;
                    res.hitPos = q.origin + q.dir_or_radius * t;
                    res.hitNormal = normalize(res.hitPos - p.pos);
                    res.count = 1u;
                }
            }
        }
    } else if (q.qType == 5u) {
        for(var j=0u; j<params.numObstacles; j++) {
            let obs = obstacles[j];
            if (q.mask != 0xFFFFFFFFu && (obs.object_data & q.mask) == 0u) { continue; }
            let info = getSDFInfo(q.origin, obs);
            if (info.x <= q.dir_or_radius.x) {
                if (res.count < 16u) { res.hits[res.count] = i32(j); }
                res.count++;
            }
        }
    } else if (q.qType == 6u) {
        var t = 0.0;
        var hit = false;
        for(var step=0; step<100; step++) {
            let p = q.origin + q.dir_or_radius * t;
            var minD = 10000.0;
            var minIdx = -1;
            var minN = vec2<f32>(0.0);
            for(var j=0u; j<params.numObstacles; j++) {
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
                res.hitIdx = minIdx;
                res.distance = t;
                res.hitPos = p;
                res.hitNormal = minN;
                break;
            }
            t += minD;
            if (t > q.maxDist) { break; }
        }
    } else if (q.qType == 7u) {
        let rSq = q.dir_or_radius.x * q.dir_or_radius.x;
        for(var j=0u; j<params.mpm_numParticles; j++) {
            let p = physicsData.mpm_particles[j];
            if (p.mass <= 0.0) { continue; }
            let dx = p.pos.x - q.origin.x; let dy = p.pos.y - q.origin.y;
            if (dx*dx + dy*dy <= rSq) {
                if (res.count < 16u) { res.hits[res.count] = i32(j); }
                res.count++;
            }
        }
    } else if (q.qType == 8u) {
        var minT = q.maxDist;
        for(var j=0u; j<params.mpm_numParticles; j++) {
            let p = physicsData.mpm_particles[j];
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
                    res.hitIdx = i32(j);
                    res.distance = t;
                    res.hitPos = q.origin + q.dir_or_radius * t;
                    res.hitNormal = normalize(res.hitPos - p.pos);
                    res.count = 1u;
                }
            }
        }
    }

    queryResults[i] = res;
}
