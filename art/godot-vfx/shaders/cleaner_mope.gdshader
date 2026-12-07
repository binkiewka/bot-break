shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.4;

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	// Drifting comic sigh puffs rising slightly
	float lift = u_progress * 0.35;
	vec2 c1 = vec2(-0.18, 0.05 - lift);
	vec2 c2 = vec2(0.18, 0.08 - lift * 0.9);
	vec2 c3 = vec2(0.0, -0.10 - lift * 1.1);

	float puff =
		smoothstep(0.28, 0.08, length(p - c1)) +
		smoothstep(0.26, 0.08, length(p - c2)) +
		smoothstep(0.32, 0.10, length(p - c3));

	// Small descending teardrop/rain streaks
	float drop1 = smoothstep(0.04, 0.01, abs(p.x + 0.14)) * smoothstep(0.10, 0.0, abs(p.y - (0.28 + u_progress * 0.25)));
	float drop2 = smoothstep(0.04, 0.01, abs(p.x - 0.16)) * smoothstep(0.10, 0.0, abs(p.y - (0.20 + u_progress * 0.28)));

	float fade = sin(clamp(u_progress, 0.0, 1.0) * 3.14159);
	vec3 col = mix(vec3(0.45, 0.68, 0.98), vec3(0.75, 0.88, 1.0), clamp(drop1 + drop2, 0.0, 1.0));
	float alpha = clamp((puff * 0.55 + drop1 + drop2) * fade, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
