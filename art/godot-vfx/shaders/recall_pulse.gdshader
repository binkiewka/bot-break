shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.35;

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float angle = atan(p.y, p.x);

	// Expanding primary graphic recall ring
	float ring_radius = mix(0.12, 0.88, 1.0 - pow(1.0 - u_progress, 2.2));
	float ring_width = mix(0.09, 0.032, u_progress);
	float ring = smoothstep(ring_width, 0.0, abs(r - ring_radius));

	// Dashed outer scan arc
	float outer_r = ring_radius + 0.11;
	float dash = smoothstep(0.15, 0.35, sin(angle * 12.0 + u_progress * 6.2831));
	float outer_ring = smoothstep(0.025, 0.0, abs(r - outer_r)) * dash * 0.85;

	// Inner crisp reticle flash early in pulse
	float inner_r = mix(0.04, 0.42, u_progress);
	float inner_ring = smoothstep(0.02, 0.0, abs(r - inner_r)) * (1.0 - u_progress) * 0.9;

	// Soft halo around primary ring
	float halo = exp(-pow((r - ring_radius) / 0.085, 2.0)) * 0.42;

	float fade = 1.0 - smoothstep(0.55, 1.0, u_progress);
	float edge_clip = 1.0 - smoothstep(0.90, 0.99, r);

	float intensity = (ring * 1.25 + outer_ring + inner_ring + halo) * fade * edge_clip;
	float hot_core = ring * 0.7 * fade * edge_clip;

	// Neutral bright white/cool-ice so Canvas 2D runtime tinting works cleanly for all 6 colors
	vec3 col = mix(vec3(0.86, 0.96, 1.0), vec3(1.0), clamp(hot_core, 0.0, 1.0));
	float alpha = clamp(intensity, 0.0, 1.0);
	COLOR = vec4(col, alpha);
}
