extends SceneTree

const FRAME_SIZE: int = 256
const FRAME_COUNT: int = 8


func _init() -> void:
	call_deferred("_run_bake")


func _run_bake() -> void:
	var out_dir: String = ProjectSettings.globalize_path("res://../../web/public/assets")
	DirAccess.make_dir_recursive_absolute(out_dir)

	await _bake_shader_strip(
		"res://shaders/recall_pulse.gdshader",
		out_dir.path_join("vfx_recall_pulse.png")
	)
	await _bake_shader_strip(
		"res://shaders/hit_burst.gdshader",
		out_dir.path_join("vfx_hit_burst.png")
	)
	await _bake_shader_strip(
		"res://shaders/miss_ring.gdshader",
		out_dir.path_join("vfx_miss_ring.png")
	)
	await _bake_shader_strip(
		"res://shaders/gold_aura.gdshader",
		out_dir.path_join("vfx_gold_aura.png")
	)
	await _bake_shader_strip(
		"res://shaders/cleaner_mope.gdshader",
		out_dir.path_join("vfx_cleaner_mope.png")
	)

	print("GODOT_VFX_BAKE_COMPLETE")
	quit(0)


func _bake_shader_strip(shader_path: String, out_path: String) -> void:
	var viewport := SubViewport.new()
	viewport.size = Vector2i(FRAME_SIZE, FRAME_SIZE)
	viewport.transparent_bg = true
	viewport.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	get_root().add_child(viewport)

	var rect := ColorRect.new()
	rect.size = Vector2(FRAME_SIZE, FRAME_SIZE)
	rect.color = Color(1, 1, 1, 0)

	var shader: Shader = load(shader_path)
	var mat := ShaderMaterial.new()
	mat.shader = shader
	rect.material = mat
	viewport.add_child(rect)

	var strip: Image = Image.create(FRAME_SIZE * FRAME_COUNT, FRAME_SIZE, false, Image.FORMAT_RGBA8)

	for i in range(FRAME_COUNT):
		var progress: float = float(i) / float(FRAME_COUNT - 1)
		# Keep frame 0 slightly past 0 and last frame slightly before 1 so every frame is expressive
		var mapped: float = lerpf(0.06, 0.94, progress)
		mat.set_shader_parameter("u_progress", mapped)
		await process_frame
		await process_frame
		await process_frame
		var frame_img: Image = viewport.get_texture().get_image()
		strip.blit_rect(frame_img, Rect2i(0, 0, FRAME_SIZE, FRAME_SIZE), Vector2i(i * FRAME_SIZE, 0))

	var err: Error = strip.save_png(out_path)
	if err != OK:
		push_error("Failed saving %s (err=%d)" % [out_path, err])
		quit(1)
		return
	print("Saved VFX strip: %s (%dx%d)" % [out_path, strip.get_width(), strip.get_height()])
	viewport.queue_free()
	await process_frame
