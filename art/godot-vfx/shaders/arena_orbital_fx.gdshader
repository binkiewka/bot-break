shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(283.1, 419.7));
	p += dot(p, p + 23.6);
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
	// Aerospace plasma airlock glow & crisp cyan anamorphic lens flare
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 drift = vec2(cos(phase), sin(phase)) * 0.45;

	float mist = fbm(p * 2.8 + drift);
	float pulse = 0.72 + 0.28 * sin(phase);
	float dc = r / 0.24;
	float dh = r / 0.68;
	float core = exp(-(dc * dc)) * pulse;
	float halo = exp(-(dh * dh)) * (0.24 + 0.46 * mist);
	float flare = exp(-abs(p.y) * 18.0) * exp(-abs(p.x) * 1.6) * 0.60 * pulse;

	float edge = 1.0 - smoothstep(0.68, 0.98, r);
	vec3 plasma = vec3(0.10, 0.84, 1.0);
	vec3 ice = vec3(0.86, 0.96, 1.0);
	vec3 col = mix(plasma, ice, clamp(core * 0.80 + flare * 0.75, 0.0, 1.0));
	float alpha = clamp((core * 0.68 + halo * 0.44 + flare) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
