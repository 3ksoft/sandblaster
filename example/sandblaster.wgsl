// Call sandblasterSplash with top-left UVs, display width/height and seconds.
// The result is display RGB. Hold at 3 seconds for a static title.
fn sandNoise(cell: vec2f) -> f32 {
    let p = fract(vec3f(cell.xyx) * vec3f(0.1031, 0.1030, 0.0973));
    let q = p + dot(p, p.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

// Each number is one row of the lettering, most significant pixel first.
const sandLetters = array(
    15u,24u,24u,14u, 3u, 3u,30u, // S
    14u,27u,27u,31u,27u,27u,27u, // A
    25u,29u,29u,31u,23u,23u,19u, // N
    30u,27u,27u,27u,27u,27u,30u, // D
    30u,27u,27u,30u,27u,27u,30u, // B
    24u,24u,24u,24u,24u,24u,31u, // L
    31u,31u,12u,12u,12u,12u,12u, // T
    31u,24u,24u,30u,24u,24u,31u, // E
    30u,27u,27u,30u,28u,30u,27u  // R
);
const sandWord = array(0u,1u,2u,3u,4u,5u,1u,0u,6u,7u,8u);
const sandCredit = array(
    6u,5u,6u,4u,4u, 2u,5u,5u,5u,2u, 17u,17u,21u,21u,10u, 7u,4u,6u,4u,7u,
    6u,5u,6u,5u,5u, 7u,4u,6u,4u,7u, 6u,5u,5u,5u,6u, 0u,0u,0u,0u,0u,
    6u,5u,6u,5u,6u, 5u,5u,2u,2u,2u
);

fn sandType(p: vec2f) -> bool {
    let x = u32(p.x);
    let y = u32(p.y);
    if (p.x < 0.0 || p.y < 0.0 || x >= 65u || y >= 7u || x % 6u == 5u) { return false; }
    let row = sandLetters[sandWord[x / 6u] * 7u + y];
    return (row & (16u >> (x % 6u))) != 0u;
}

// Three cut bars form a forward-leaning S with two open counters.
fn sandMark(p: vec2f) -> bool {
    let x = p.x + 0.29 * p.y;
    let y = p.y;
    let edge = abs(x) + max(0.0, abs(y) - 5.0);
    if (abs(y) >= 8.0 || edge >= 9.0) { return false; }
    if (abs(y) < 1.8) { return abs(x + 0.85 * y) < 7.5; }
    if (abs(y) >= 4.6) { return abs(x) < 8.8; }
    if (y > 0.0) { return x > 4.1 && x < 9.0 + (y - 4.6); }
    return x < -4.1 && x > -9.0 - (y + 4.6);
}

fn sandblasterSplash(uv: vec2f, aspect: f32, seconds: f32) -> vec3f {
    let p = (uv - 0.5) * vec2f(aspect, 1.0) * max(46.0, 76.0 / aspect);
    return sandScene(p, seconds, false);
}

fn sandScene(p: vec2f, seconds: f32, horizontal: bool) -> vec3f {
    let t = fract(seconds / 6.0) * 6.0;
    let grain = sandNoise(floor(p * 2.0));
    let mark = p + select(vec2f(0.0, 5.5), vec2f(31.0, 0.0), horizontal);
    let title = p - select(vec2f(0.0, 11.5), vec2f(16.0, 3.5), horizontal);
    let word = title + vec2f(32.5 + 0.16 * title.y, 3.5);
    let credit = p + select(vec2f(20.5, 21.0), vec2f(4.5, 7.0), horizontal);
    let gold = vec3f(1.0, 0.66, 0.16);
    let ember = vec3f(1.0, 0.24, 0.045);
    let ivory = vec3f(1.0, 0.94, 0.79);
    let arrival = 0.94 + p.x * 0.018 + p.y * 0.018;
    let departure = 4.66 + p.x * 0.019 - p.y * 0.014;
    let age = min(t - arrival, departure - t);
    let solid = smoothstep(-0.25, 0.18, age + (grain - 0.5) * 0.6);
    let flash = exp(-abs(age) * 4.0);
    let shine = exp(-abs(p.x + 0.48 * p.y - (t - 2.75) * 47.0) * 0.29);
    let halo = exp(-0.006 * dot(mark, mark));
    var color = vec3f(0.025, 0.029, 0.058) + vec3f(0.11, 0.048, 0.016) * halo * solid;

    // Advect three depths of grit across the advancing and receding edges.
    for (var layer = 0; layer < 3; layer++) {
        let depth = f32(layer);
        let speed = 16.0 + depth * 14.0;
        let flow = p + vec2f(-speed * t, 3.0 * sin(p.x * 0.09 - t * 3.0 + depth));
        let cell = floor(flow * vec2f(1.45 - depth * 0.43, 2.0 - depth * 0.51));
        let seed = sandNoise(cell + depth * 71.0);
        let dust = exp(-abs(age + 0.21) * 3.1) * exp(-0.0025 * p.y * p.y);
        let spark = smoothstep(0.985 - 0.35 * dust, 1.0, seed);
        color += mix(ember, gold, fract(seed * 71.0)) * spark * (dust + 0.09 * solid);

        // Backtrack a fleck to its place in the logo along a wind-blown arc.
        let flight = max(0.0, -age + 0.16);
        let drift = flight * vec2f(select(-speed, speed, t > 3.0),
            7.0 * sin(floor(p.x * 0.3) + depth * 8.0) - 6.0 + 5.0 * flight);
        if (flight > 0.0 && flight < 1.5 && seed > 0.54) {
            if (sandMark(mark - drift) || sandType(word - drift)) {
                color += mix(gold, ivory, seed) * (1.0 - smoothstep(0.0, 1.5, flight)) * (1.0 - solid);
            }
        }
    }

    var ink = vec3f(0.0);
    if (sandMark(mark)) {
        ink = mix(gold, ember, smoothstep(-5.0, 8.0, mark.y));
        if (mark.y < -6.9) { ink = ivory; }
    }
    // Detached sand streaks follow the slant of the emblem.
    let trail = mark.x + mark.y * 0.29;
    if (trail < -10.0 && trail > -21.0 && abs(mark.y) < 8.0) {
        let stripe = sandNoise(vec2f(floor(mark.y), 7.0));
        if (stripe > 0.42 && trail > -10.0 - stripe * 10.0 && grain > (-trail - 10.0) * 0.075) {
            ink = gold * stripe;
        }
    }
    if (sandType(word - vec2f(0.0, 0.65))) { ink = vec3f(0.32, 0.095, 0.04); }
    if (sandType(word)) { ink = select(gold, ivory, word.x < 24.0); }
    if (all(credit >= vec2f(0.0)) && credit.x < 41.0 && credit.y < 5.0) {
        let x = u32(credit.x);
        let y = u32(credit.y);
        // The W takes two extra columns.
        let wide = x >= 8u && x < 14u;
        let column = x - select(0u, 2u, x >= 14u);
        let letter = select(column / 4u, 2u, wide);
        let bit = select(4u, 16u, wide) >> select(column % 4u, x % 8u, wide);
        if ((sandCredit[letter * 5u + y] & bit) != 0u) { ink = vec3f(0.57, 0.63, 0.74); }
    }
    if (any(ink > vec3f(0.0))) {
        color = mix(color, ink * (0.9 + grain * 0.14) + ivory * (shine * 0.65 + flash), solid);
    }
    let fade = smoothstep(0.0, 0.32, min(t, 6.0 - t));
    return clamp(color + gold * flash * 0.12, vec3f(0.0), vec3f(1.0)) * fade;
}
