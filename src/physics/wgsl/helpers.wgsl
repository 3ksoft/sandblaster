
fn getInvMass(i: u32) -> f32 {
    let p = particles[i];
    // Bit 17 (bit 1 of flags starting at 16) is 'isSimAlways'
    if (params.is_paused == 1u && ((p.object_data >> 16u) & 2u) == 0u) { return 0.0; }
    if (p.mass <= 0.0) { return 0.0; }
    return 1.0 / p.mass;
}

fn getCellIDClamp(pos: vec2<f32>) -> vec2<i32> {
    // cellSize must be >= max interaction distance (radius * 2 = 1.0)
    let cellSize = 1.0; let gridW = 64i; let gridH = 64i;
    // Using offset 32 to center the 64x64 grid on the world origin
    let x = clamp(i32(floor((pos.x + 32.0) / cellSize)), 0, gridW - 1);
    let y = clamp(i32(floor((pos.y + 32.0) / cellSize)), 0, gridH - 1);
    return vec2<i32>(x, y);
}
