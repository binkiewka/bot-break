shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(269.5, 183.3));
	p += dot(p, p + 41.2);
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
		p = rot * p * 2.02;
		a *= 0.5;
	}
	return v;
}

void fragment() {
	// Realistic rolling graveyard ground mist & spectral moonlight haze (zero pinwheels)
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float phase = u_progress * 6.2831853;
	vec2 drift_a = vec2(cos(phase), sin(phase)) * 0.45;
	vec2 drift_b = vec2(-sin(phase), cos(phase)) * 0.65;

	float n1 = fbm(p * 2.2 + drift_a);
	float n2 = fbm(p * 3.6 + drift_b + vec2(n1 * 0.9, -n1 * 0.6));
	float cloud = smoothstep(0.24, 0.86, n2);

	float dr = r / 0.66;
	float radial = exp(-(dr * dr));
	float edge = 1.0 - smoothstep(0.62, 0.98, r);

	vec3 moonlight_blue = vec3(0.42, 0.58, 0.78);
	vec3 ecto_teal = vec3(0.28, 0.88, 0.68);
	vec3 col = mix(moonlight_blue, ecto_teal, clamp(n1 * 0.85, 0.0, 1.0));
	float alpha = clamp(radial * (0.28 + 0.72 * cloud) * 0.68 * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
