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