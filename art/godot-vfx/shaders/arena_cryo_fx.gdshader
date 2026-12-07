shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(211.7, 347.3));
	p += dot(p, p + 33.9);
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
	for (int i = 0; i < 5; i++) {
		v += a * vnoise(p);
		p = rot * p * 2.03;
		a *= 0.5;
	}
	return v;
}

void fragment() {
	// Sub-zero liquid-nitrogen cryogenic vapor billowing softly
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 d1 = vec2(cos(phase), sin(phase)) * 0.45;
	vec2 d2 = vec2(-sin(phase), cos(phase)) * 0.60;

	float n1 = fbm(p * 2.4 + d1);
	float n2 = fbm(p * 3.8 + d2 + vec2(n1 * 0.8, n1 * 0.5));
	float vapor = smoothstep(0.22, 0.86, n2);
	float dr = r / 0.68;
	float radial = exp(-(dr * dr));

	float crystals = 0.0;
	for (int i = 0; i < 5; i++) {
		float fi = float(i);
		float a = phase + fi * 1.2566;
		vec2 cp = vec2(cos(a) * (0.24 + 0.08 * fi), sin(a + fi * 1.3) * 0.34);
		float dc = length(p - cp) / 0.045;
		crystals += exp(-(dc * dc)) * (0.4 + 0.3 * sin(phase * 2.0 + fi));
	}

	float edge = 1.0 - smoothstep(0.64, 0.98, r);
	vec3 ice_blue = vec3(0.32, 0.82, 1.0);
	vec3 frost_white = vec3(0.86, 0.97, 1.0);
	vec3 col = mix(ice_blue, frost_white, clamp(vapor * 0.72 + crystals * 0.8, 0.0, 1.0));
	float alpha = clamp((radial * (0.28 + 0.68 * vapor) * 0.66 + crystals * 0.45) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
