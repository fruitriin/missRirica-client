# 各ターゲット（App / ShareExtension / NotificationService）に PrivacyInfo.xcprivacy を
# リソースとして登録する（リリース準備 Plan 0014）。実行: cd ios/App && bundle exec ruby add_privacy_manifests.rb
# 冪等: 既に登録済みのターゲットは何もしない。
require 'xcodeproj'

project = Xcodeproj::Project.open('App.xcodeproj')

{ 'App' => 'App', 'ShareExtension' => 'ShareExtension', 'NotificationService' => 'NotificationService' }.each do |target_name, group_path|
  target = project.targets.find { |t| t.name == target_name } or abort "#{target_name} ターゲットが見つかりません"
  if target.resources_build_phase.files_references.any? { |r| r&.path&.end_with?('PrivacyInfo.xcprivacy') }
    puts "#{target_name}: 登録済み（何もしません）"
    next
  end
  group = project.main_group.children.find { |g| g.respond_to?(:path) && g.path == group_path } or abort "#{group_path} グループが見つかりません"
  ref = group.files.find { |f| f.path == 'PrivacyInfo.xcprivacy' } || group.new_reference('PrivacyInfo.xcprivacy')
  target.resources_build_phase.add_file_reference(ref)
  puts "#{target_name}: PrivacyInfo.xcprivacy を登録しました"
end

project.save
