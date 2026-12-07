extends SceneTree

const FRAME_SIZE: int = 256
const FRAME_COUNT: int = 12


func _init() -> void:
	call_deferred("_run_bake")


func _run_bake() -> void:
	var out_dir: String = ProjectSettings.globalize_path("res://../../web/public/assets")
	DirAccess.make_dir_recursive_absolute(out_dir)

	var shaders: Array[Array] = [
		["res://shaders/arena_carnival_fx.gdshader", "vfx_arena_carnival.png"],
		["res://shaders/arena_saloon_fx.gdshader", "vfx_arena_saloon.png"],
		["res://shaders/arena_tactical_fx.gdshader", "vfx_arena_tactical.png"],
		["res://shaders/arena_haunted_fx.gdshader", "vfx_arena_haunted.png"],
		["res://shaders/arena_pirate_fx.gdshader", "vfx_arena_pirate.png"],
		["res://shaders/arena_holodeck_fx.gdshader", "vfx_arena_holodeck.png"],
	]

	for entry: Array in shaders:
		var shader_path: String = entry[0]
		var out_name: String = entry[1]
		await _bake_shader_strip(shader_path, out_dir.path_join(out_name))

	print("GODOT_RANGE_VFX_COMPLETE")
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

	for i: int in range(FRAME_COUNT):
		var progress: float = float(i) / float(FRAME_COUNT)
		mat.set_shader_parameter("u_progress", progress)
		await process_frame
		await process_frame
		await process_frame
		var frame_img: Image = viewport.get_texture().get_image()
		strip.blit_rect(
			frame_img, Rect2i(0, 0, FRAME_SIZE, FRAME_SIZE), Vector2i(i * FRAME_SIZE, 0)
		)

	var err: Error = strip.save_png(out_path)
	if err != OK:
		push_error("Failed saving %s (err=%d)" % [out_path, err])
		quit(1)
		return
	print("Saved Range VFX strip: %s (%dx%d)" % [out_path, strip.get_width(), strip.get_height()])
	viewport.queue_free()
	await process_frame
