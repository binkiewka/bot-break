shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(157.1, 389.7));
	p += dot(p, p + 31.4);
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
	// Realistic shipboard brazier/torch fire plume + sea mist embers
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 loop_uv = vec2(cos(phase), sin(phase)) * 0.60;

	float turb = fbm(p * 3.4 + loop_uv);
	float lick = 0.86 + 0.14 * sin(phase * 2.0 + turb * 3.0);
	vec2 fp = vec2((p.x + (turb - 0.5) * 0.28) * 1.38, p.y * 0.88 + 0.14);
	float dp = length(fp) / (0.32 * lick);
	float dg = r / 0.72;
	float plume = exp(-(dp * dp));
	float glow = exp(-(dg * dg)) * (0.28 + 0.42 * turb);

	float embers = 0.0;
	for (int i = 0; i < 6; i++) {
		float fi = float(i);
		float t = fract(u_progress + fi * 0.16667);
		float ex = sin(fi * 2.3 + phase) * 0.24;
		float ey = mix(0.32, -0.78, t);
		float de = length(p - vec2(ex, ey)) / 0.030;
		embers += exp(-(de * de)) * (1.0 - t) * smoothstep(0.0, 0.12, t);
	}

	float edge = 1.0 - smoothstep(0.68, 0.98, r);
	vec3 fire_deep = vec3(0.98, 0.42, 0.10);
	vec3 fire_hot = vec3(1.0, 0.90, 0.54);
	vec3 col = mix(fire_deep, fire_hot, clamp(plume * 0.88 + embers * 0.9, 0.0, 1.0));
	float alpha = clamp((plume * 0.82 + glow * 0.46 + embers * 0.70) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
