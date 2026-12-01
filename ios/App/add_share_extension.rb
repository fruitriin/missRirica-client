# ShareExtension ターゲットを App.xcodeproj に追加する一回きりのセットアップスクリプト
# （Plan 0012 Phase B）。実行: cd ios/App && bundle exec ruby add_share_extension.rb
# 冪等: 既に ShareExtension ターゲットがあれば何もしない。
require 'xcodeproj'

project = Xcodeproj::Project.open('App.xcodeproj')

if project.targets.any? { |t| t.name == 'ShareExtension' }
  puts 'ShareExtension ターゲットは既に存在します（何もしません）'
  exit 0
end

app_target = project.targets.find { |t| t.name == 'App' } or abort 'App ターゲットが見つかりません'

# ---- 1. App ターゲットに RiricaSharePlugin.swift を追加 ------------------------
app_group = project.main_group['App'] or abort 'App グループが見つかりません'
unless app_group.files.any? { |f| f.path == 'RiricaSharePlugin.swift' }
  plugin_ref = app_group.new_reference('RiricaSharePlugin.swift')
  app_target.source_build_phase.add_file_reference(plugin_ref)
  puts 'App に RiricaSharePlugin.swift を追加しました'
end

# ---- 2. ShareExtension ターゲットを作成 ---------------------------------------
ext_target = project.new_target(:app_extension, 'ShareExtension', :ios, '18.2')

ext_group = project.main_group.new_group('ShareExtension', 'ShareExtension')
vc_ref = ext_group.new_reference('ShareViewController.swift')
ext_group.new_reference('Info.plist')
ext_group.new_reference('ShareExtension.entitlements')
ext_target.source_build_phase.add_file_reference(vc_ref)

ext_target.build_configurations.each do |config|
  s = config.build_settings
  s['PRODUCT_BUNDLE_IDENTIFIER'] = 'space.riinswork.missririca.share'
  s['INFOPLIST_FILE'] = 'ShareExtension/Info.plist'
  s['CODE_SIGN_ENTITLEMENTS'] = 'ShareExtension/ShareExtension.entitlements'
  s['CODE_SIGN_STYLE'] = 'Automatic'
  s['DEVELOPMENT_TEAM'] = '4Z474DZ677'
  s['SWIFT_VERSION'] = '5.0'
  s['IPHONEOS_DEPLOYMENT_TARGET'] = '18.2'
  s['MARKETING_VERSION'] = '2.0.0'
  s['CURRENT_PROJECT_VERSION'] = '1'
  s['TARGETED_DEVICE_FAMILY'] = '1,2'
  s['GENERATE_INFOPLIST_FILE'] = 'NO'
  s['SKIP_INSTALL'] = 'YES'
end

# ---- 3. App に埋め込む（依存 + Embed Foundation Extensions） -------------------
app_target.add_dependency(ext_target)

embed_phase = app_target.new_copy_files_build_phase('Embed Foundation Extensions')
embed_phase.symbol_dst_subfolder_spec = :plug_ins
build_file = embed_phase.add_file_reference(ext_target.product_reference)
build_file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }

project.save
puts 'ShareExtension ターゲットを追加しました'
