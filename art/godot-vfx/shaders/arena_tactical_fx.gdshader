shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(191.3, 417.9));
	p += dot(p, p + 29.7);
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
		p = rot * p * 2.05;
		a *= 0.5;
	}
	return v;
}

void fragment() {
	// Realistic killhouse industrial amber warning strobe & drifting gunsmoke haze
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 loop_uv = vec2(cos(phase), sin(phase)) * 0.5;

	float smoke = fbm(p * 2.8 + loop_uv);
	float sp = 0.5 + 0.5 * sin(phase);
	float pulse = 0.55 + 0.45 * (sp * sp);
	float dc = r / 0.24;
	float ds = r / 0.70;
	float core = exp(-(dc * dc)) * pulse;
	float scatter = exp(-(ds * ds)) * (0.30 + 0.55 * smoke) * (0.65 + 0.35 * pulse);

	// Soft anamorphic lens flare bar across the strobe beacon
	float flare = exp(-abs(p.y) * 16.0) * exp(-abs(p.x) * 1.9) * 0.45 * pulse;

	float edge = 1.0 - smoothstep(0.68, 0.98, r);
	vec3 strobe_amber = vec3(1.0, 0.54, 0.10);
	vec3 hot_filament = vec3(1.0, 0.92, 0.72);
	vec3 col = mix(strobe_amber, hot_filament, clamp(core * 0.85 + flare, 0.0, 1.0));
	float alpha = clamp((core * 0.72 + scatter * 0.52 + flare) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
