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
	// Molten furnace heat shimmer & rising incandescent slag embers
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 drift = vec2(cos(phase), sin(phase)) * 0.60;

	float turb = fbm(p * 3.2 + drift);
	float flicker = 0.88 + 0.12 * sin(phase * 2.0 + turb * 2.6);
	vec2 fp = vec2((p.x + (turb - 0.5) * 0.25) * 1.25, p.y * 0.90 + 0.10);
	float dp = length(fp) / (0.36 * flicker);
	float dg = r / 0.74;
	float heat = exp(-(dp * dp));
	float glow = exp(-(dg * dg)) * (0.30 + 0.44 * turb);

	float sparks = 0.0;
	for (int i = 0; i < 7; i++) {
		float fi = float(i);
		float t = fract(u_progress + fi * 0.142857);
		float ex = sin(fi * 2.4 + phase) * 0.34;
		float ey = mix(0.45, -0.82, t);
		float de = length(p - vec2(ex, ey)) / 0.028;
		sparks += exp(-(de * de)) * (1.0 - t) * smoothstep(0.0, 0.12, t);
	}

	float edge = 1.0 - smoothstep(0.66, 0.98, r);
	vec3 molten = vec3(1.0, 0.34, 0.06);
	vec3 white_hot = vec3(1.0, 0.86, 0.42);
	vec3 col = mix(molten, white_hot, clamp(heat * 0.82 + sparks * 0.95, 0.0, 1.0));
	float alpha = clamp((heat * 0.76 + glow * 0.48 + sparks * 0.78) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
