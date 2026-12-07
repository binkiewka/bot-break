shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(127.1, 311.7));
	p += dot(p, p + 34.23);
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
		p = rot * p * 2.03;
		a *= 0.5;
	}
	return v;
}

void fragment() {
	// Realistic oil lantern flame & dusty western heat haze
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 loop_uv = vec2(cos(phase), sin(phase)) * 0.55;

	float turb = fbm(p * 3.2 + loop_uv + vec2(0.0, p.y * 1.4));
	float flicker = 0.88 + 0.12 * sin(phase) + 0.06 * cos(phase * 2.0);
	vec2 fp = vec2((p.x + (turb - 0.5) * 0.22) * 1.45, p.y * 0.92 + 0.14);
	float df = length(fp) / (0.30 * flicker);
	float dh = r / 0.72;
	float flame = exp(-(df * df));
	float smoke_haze = exp(-(dh * dh)) * (0.32 + 0.38 * turb);

	float embers = 0.0;
	for (int i = 0; i < 5; i++) {
		float fi = float(i);
		float t = fract(u_progress + fi * 0.2);
		float ex = (fi - 2.0) * 0.10 + 0.07 * sin(phase + fi * 2.1);
		float ey = mix(0.28, -0.78, t);
		float de = length(p - vec2(ex, ey)) / 0.032;
		embers += exp(-(de * de)) * (1.0 - t) * smoothstep(0.0, 0.15, t);
	}

	float edge = 1.0 - smoothstep(0.68, 0.98, r);
	vec3 oil_amber = vec3(0.98, 0.44, 0.12);
	vec3 wick_gold = vec3(1.0, 0.90, 0.62);
	vec3 col = mix(oil_amber, wick_gold, clamp(flame * 0.92 + embers * 0.85, 0.0, 1.0));
	float alpha = clamp((smoke_haze * 0.52 + flame * 0.78 + embers * 0.65) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
