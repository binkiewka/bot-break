shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(251.9, 179.3));
	p += dot(p, p + 37.1);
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
	// Warm conservatory grow-lamp volumetric haze & drifting bioluminescent spores
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 drift = vec2(cos(phase), sin(phase)) * 0.42;

	float mist = fbm(p * 2.4 + drift);
	float dh = r / 0.70;
	float haze = exp(-(dh * dh)) * (0.28 + 0.48 * mist);

	float spores = 0.0;
	for (int i = 0; i < 6; i++) {
		float fi = float(i);
		float a = phase + fi * 1.0472;
		vec2 sp = vec2(cos(a) * (0.22 + 0.07 * fi), sin(a + fi * 1.7) * 0.36);
		float ds = length(p - sp) / 0.048;
		spores += exp(-(ds * ds)) * (0.45 + 0.35 * sin(phase + fi * 2.0));
	}

	float edge = 1.0 - smoothstep(0.64, 0.98, r);
	vec3 mint = vec3(0.24, 0.94, 0.58);
	vec3 warm_gold = vec3(1.0, 0.84, 0.42);
	vec3 col = mix(mint, warm_gold, clamp(mist * 0.65 + spores * 0.7, 0.0, 1.0));
	float alpha = clamp((haze * 0.54 + spores * 0.52) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
