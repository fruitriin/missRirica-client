# 通知サービス拡張（NotificationService）ターゲットを App.xcodeproj に追加する一回きりの
# セットアップスクリプト（Plan 0011 項目5）。実行: cd ios/App && bundle exec ruby add_notification_service.rb
# 冪等: 既に NotificationService ターゲットがあれば何もしない。
require 'xcodeproj'

project = Xcodeproj::Project.open('App.xcodeproj')

if project.targets.any? { |t| t.name == 'NotificationService' }
  puts 'NotificationService ターゲットは既に存在します（何もしません）'
  exit 0
end

app_target = project.targets.find { |t| t.name == 'App' } or abort 'App ターゲットが見つかりません'

ext_target = project.new_target(:app_extension, 'NotificationService', :ios, '18.2')

ext_group = project.main_group.new_group('NotificationService', 'NotificationService')
src_ref = ext_group.new_reference('NotificationService.swift')
ext_group.new_reference('Info.plist')
ext_target.source_build_phase.add_file_reference(src_ref)

ext_target.build_configurations.each do |config|
  s = config.build_settings
  s['PRODUCT_NAME'] = '$(TARGET_NAME)'
  s['PRODUCT_BUNDLE_IDENTIFIER'] = 'space.riinswork.missririca.nse'
  s['INFOPLIST_FILE'] = 'NotificationService/Info.plist'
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

app_target.add_dependency(ext_target)

# 既存の Embed Foundation Extensions（ShareExtension が作ったもの）に相乗りする
embed_phase = app_target.copy_files_build_phases.find { |p| p.name == 'Embed Foundation Extensions' }
unless embed_phase
  embed_phase = app_target.new_copy_files_build_phase('Embed Foundation Extensions')
  embed_phase.symbol_dst_subfolder_spec = :plug_ins
end
build_file = embed_phase.add_file_reference(ext_target.product_reference)
build_file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }

project.save
puts 'NotificationService ターゲットを追加しました'
