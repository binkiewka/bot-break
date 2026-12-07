shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.25;

float hash21(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float angle = atan(p.y, p.x);

	// 8-point crisp graphic starburst flash
	float rays = pow(abs(cos(angle * 4.0 + 0.35)), 6.0);
	float flash_r = mix(0.18, 0.65, u_progress);
	float flash = smoothstep(flash_r, 0.0, r) * (0.35 + 0.65 * rays) * (1.0 - smoothstep(0.0, 0.45, u_progress));

	// Expanding shock ring
	float shock_r = mix(0.10, 0.86, 1.0 - pow(1.0 - u_progress, 2.0));
	float shock = smoothstep(0.055 * (1.0 - 0.5 * u_progress), 0.0, abs(r - shock_r)) * (1.0 - u_progress);

	// Flying geometric receipt-confetti chips (8 deterministic directions)
	float chips = 0.0;
	vec3 chip_col = vec3(1.0);
	for (int i = 0; i < 8; i++) {
		float fi = float(i);
		float a = fi * 0.785398 + (hash21(vec2(fi, 3.1)) - 0.5) * 0.35;
		float spd = 0.52 + hash21(vec2(fi, 9.4)) * 0.38;
		vec2 dir = vec2(cos(a), sin(a));
		vec2 pos = dir * (0.08 + spd * u_progress);
		vec2 d = p - pos;
		// Rotate each chip
		float rot = a + u_progress * (3.0 + fi);
		float cr = cos(rot);
		float sr = sin(rot);
		vec2 rd = vec2(cr * d.x - sr * d.y, sr * d.x + cr * d.y);
		float rect = step(abs(rd.x), 0.048) * step(abs(rd.y), 0.028);
		if (rect > 0.5) {
			chips = 1.0;
			chip_col = (i % 2 == 0) ? vec3(0.98, 0.98, 0.95) : vec3(1.0, 0.55, 0.25);
		}
	}
	float chip_fade = (1.0 - smoothstep(0.58, 1.0, u_progress));
	chips *= chip_fade;

	float edge_clip = 1.0 - smoothstep(0.92, 0.99, r);
	vec3 base_col = mix(vec3(1.0, 0.85, 0.45), vec3(1.0), clamp(flash + shock * 0.8, 0.0, 1.0));
	vec3 final_col = mix(base_col, chip_col, clamp(chips, 0.0, 1.0));
	float alpha = clamp((flash + shock + chips) * edge_clip, 0.0, 1.0);
	COLOR = vec4(final_col, alpha);
}
