shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(317.7, 241.3));
	p += dot(p, p + 19.8);
	return fract(p.x * p.y);
}

float vnoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
		mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
		f.y
	);
}

float fbm(vec2 p) {
	float v = 0.0;
	float a = 0.5;
	mat2 rot = mat2(vec2(0.8, 0.6), vec2(-0.6, 0.8));
	for (int i = 0; i < 4; i++) {
		v += a * vnoise(p);
		p = rot * p * 2.02;
		a *= 0.5;
	}
	return v;
}

void fragment() {
	// Realistic sci-fi holographic emitter bloom, optical anamorphic flare & fine scan mist
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 loop_uv = vec2(cos(phase), sin(phase)) * 0.45;

	float mist = fbm(p * 3.0 + loop_uv);
	float scan = 0.88 + 0.12 * sin(p.y * 42.0 - phase * 2.0);
	float pulse = 0.72 + 0.28 * sin(phase);

	float dc = r / 0.24;
	float dh = r / 0.68;
	float core = exp(-(dc * dc)) * pulse;
	float halo = exp(-(dh * dh)) * (0.28 + 0.45 * mist) * scan;
	float anamorphic = exp(-abs(p.y) * 18.0) * exp(-abs(p.x) * 1.65) * 0.62 * pulse;
	float fine_ring = smoothstep(0.018, 0.0, abs(r - (0.52 + 0.02 * sin(phase)))) * 0.28 * mist;

	float edge = 1.0 - smoothstep(0.68, 0.98, r);
	vec3 holo_cyan = vec3(0.14, 0.84, 1.0);
	vec3 holo_violet = vec3(0.76, 0.36, 0.98);
	vec3 col = mix(holo_cyan, holo_violet, clamp(mist * 0.55 + fine_ring, 0.0, 1.0));
	col = mix(col, vec3(0.88, 0.98, 1.0), clamp(core * 0.80 + anamorphic * 0.75, 0.0, 1.0));
	float alpha = clamp((core * 0.68 + halo * 0.46 + anamorphic + fine_ring) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
