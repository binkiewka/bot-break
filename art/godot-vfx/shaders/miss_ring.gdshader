shader_type canvas_item;

uniform float u_progress : hint_range(0.0, 1.0) = 0.35;

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float angle = atan(p.y, p.x);

	float ring_r = mix(0.10, 0.66, 1.0 - pow(1.0 - u_progress, 1.8));
	float dash = smoothstep(0.0, 0.25, sin(angle * 10.0));
	float ring = smoothstep(0.035, 0.0, abs(r - ring_r)) * (0.45 + 0.55 * dash);

	float fade = (1.0 - smoothstep(0.35, 1.0, u_progress)) * 0.72;
	float edge_clip = 1.0 - smoothstep(0.90, 0.99, r);

	vec3 col = vec3(0.75, 0.83, 0.94);
	COLOR = vec4(col, clamp(ring * fade * edge_clip, 0.0, 1.0));
}
