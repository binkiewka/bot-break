shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.5;

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float angle = atan(p.y, p.x);

	float pulse = 0.5 + 0.5 * sin(u_progress * 6.28318);
	float ring_r = mix(0.60, 0.72, pulse);
	float ring = smoothstep(0.06, 0.0, abs(r - ring_r));

	float rays = pow(0.5 + 0.5 * cos(angle * 6.0 + u_progress * 6.28318), 4.0);
	float glow = exp(-pow(r / 0.58, 2.0)) * (0.28 + 0.25 * rays);

	// Orbiting gold sparkles
	float sparks = 0.0;
	for (int i = 0; i < 6; i++) {
		float fi = float(i);
		float a = fi * 1.0472 + u_progress * 6.28318;
		vec2 sp = vec2(cos(a), sin(a)) * 0.74;
		float d = length(p - sp);
		sparks += smoothstep(0.075, 0.01, d);
	}

	float edge = 1.0 - smoothstep(0.90, 0.99, r);
	vec3 gold = vec3(1.0, 0.78, 0.18);
	vec3 hot = vec3(1.0, 0.96, 0.72);
	vec3 col = mix(gold, hot, clamp(ring * 0.65 + sparks, 0.0, 1.0));
	float alpha = clamp((glow + ring * 0.85 + sparks) * edge, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
