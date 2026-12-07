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
	// Quantum portal plasma energy mist & cyan/magenta anamorphic flare
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 drift = vec2(cos(phase), sin(phase)) * 0.50;

	float plasma = fbm(p * 3.0 + drift);
	float pulse = 0.74 + 0.26 * sin(phase);
	float dc = r / 0.28;
	float dh = r / 0.70;
	float core = exp(-(dc * dc)) * pulse;
	float halo = exp(-(dh * dh)) * (0.26 + 0.52 * plasma);
	float flare = exp(-abs(p.y) * 16.0) * exp(-abs(p.x) * 1.7) * 0.58 * pulse;
	float fine_ring = smoothstep(0.022, 0.0, abs(r - (0.56 + 0.025 * sin(phase)))) * 0.34 * plasma;

	float edge = 1.0 - smoothstep(0.68, 0.98, r);
	vec3 magenta = vec3(0.95, 0.18, 0.90);
	vec3 cyan = vec3(0.10, 0.90, 1.0);
	vec3 col = mix(magenta, cyan, clamp(plasma * 0.75 + fine_ring, 0.0, 1.0));
	col = mix(col, vec3(0.90, 0.96, 1.0), clamp(core * 0.72 + flare * 0.65, 0.0, 1.0));
	float alpha = clamp((core * 0.68 + halo * 0.52 + flare + fine_ring) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
