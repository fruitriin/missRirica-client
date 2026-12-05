# App ターゲットに日本語の InfoPlist.strings（ja.lproj）を登録し、プロジェクトの knownRegions に ja を足す。
# Info.plist の用途の文言（NSCameraUsageDescription など）を日本語で出すため。
# 実行: cd ios/App && bundle exec ruby add_ja_localization.rb 。冪等: 登録済みなら何もしない
require 'xcodeproj'

project = Xcodeproj::Project.open('App.xcodeproj')
changed = false

regions = project.root_object.known_regions
unless regions.include?('ja')
  regions << 'ja'
  changed = true
  puts 'knownRegions に ja を足しました'
end

target = project.targets.find { |t| t.name == 'App' } or abort 'App ターゲットが見つかりません'
group = project.main_group.children.find { |g| g.respond_to?(:path) && g.path == 'App' } or abort 'App グループが見つかりません'

variant = group.children.find { |c| c.isa == 'PBXVariantGroup' && c.name == 'InfoPlist.strings' }
unless variant
  variant = group.new_variant_group('InfoPlist.strings')
  changed = true
  puts 'InfoPlist.strings の variant group を作りました'
end

unless variant.children.any? { |f| f.path == 'ja.lproj/InfoPlist.strings' }
  ref = variant.new_reference('ja.lproj/InfoPlist.strings')
  ref.name = 'ja'
  ref.last_known_file_type = 'text.plist.strings'
  changed = true
  puts 'ja.lproj/InfoPlist.strings を登録しました'
end

unless target.resources_build_phase.files.any? { |bf| bf.file_ref == variant }
  target.resources_build_phase.add_file_reference(variant)
  changed = true
  puts 'App ターゲットのリソースに InfoPlist.strings を足しました'
end

if changed
  project.save
else
  puts '登録済み（何もしません）'
end
