shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(173.3, 389.1));
	p += dot(p, p + 27.4);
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
	// Industrial warehouse amber beacon scatter & overhead warehouse dust haze
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 drift = vec2(cos(phase), sin(phase)) * 0.45;

	float haze = fbm(p * 2.6 + drift);
	float sp = 0.5 + 0.5 * sin(phase);
	float pulse = 0.60 + 0.40 * (sp * sp);
	float dc = r / 0.26;
	float dh = r / 0.72;
	float core = exp(-(dc * dc)) * pulse;
	float scatter = exp(-(dh * dh)) * (0.28 + 0.50 * haze) * (0.72 + 0.28 * pulse);
	float flare = exp(-abs(p.y) * 16.0) * exp(-abs(p.x) * 2.0) * 0.42 * pulse;

	float edge = 1.0 - smoothstep(0.66, 0.98, r);
	vec3 amber = vec3(1.0, 0.56, 0.14);
	vec3 hot = vec3(1.0, 0.92, 0.74);
	vec3 col = mix(amber, hot, clamp(core * 0.85 + flare, 0.0, 1.0));
	float alpha = clamp((core * 0.72 + scatter * 0.50 + flare) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
