shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(234.34, 435.345));
	p += dot(p, p + 34.23);
	return fract(p.x * p.y);
}

float vnoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	float a = hash21(i);
	float b = hash21(i + vec2(1.0, 0.0));
	float c = hash21(i + vec2(0.0, 1.0));
	float d = hash21(i + vec2(1.0, 1.0));
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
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
	// Warm tungsten volumetric lamp haze & soft lens bokeh (photorealistic fairground)
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 loop_drift = vec2(cos(phase), sin(phase)) * 0.45;

	float air = fbm(p * 2.4 + loop_drift);
	float shimmer = 0.88 + 0.12 * sin(phase + air * 2.5);
	float d_core = r / 0.28;
	float d_halo = r / 0.68;
	float bloom_core = exp(-(d_core * d_core)) * shimmer;
	float bloom_halo = exp(-(d_halo * d_halo)) * (0.55 + 0.35 * air);

	// Subtle horizontal anamorphic filament streak
	float streak = exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.4) * 0.32 * shimmer;

	// Soft drifting dust motes caught in warm bulb light
	float motes = 0.0;
	for (int i = 0; i < 5; i++) {
		float fi = float(i);
		float a = phase + fi * 1.2566;
		vec2 mp = vec2(cos(a) * (0.28 + 0.08 * fi), sin(a * 1.0 + fi) * 0.34);
		float dm = length(p - mp) / 0.06;
		motes += exp(-(dm * dm)) * (0.35 + 0.25 * sin(phase + fi * 2.0));
	}

	float edge = 1.0 - smoothstep(0.66, 0.98, r);
	vec3 tungsten = vec3(1.0, 0.66, 0.28);
	vec3 filament = vec3(1.0, 0.94, 0.82);
	vec3 col = mix(tungsten, filament, clamp(bloom_core * 0.85 + streak, 0.0, 1.0));
	float alpha = clamp((bloom_core * 0.72 + bloom_halo * 0.48 + streak + motes * 0.38) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
