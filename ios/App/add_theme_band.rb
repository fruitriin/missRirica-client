# App ターゲットに ThemeBand.swift を登録する（Capacitor 9 の SwiftUI 起動でステータスバー帯を敷くため）。
# 実行: cd ios/App && bundle exec ruby add_theme_band.rb 。冪等: 登録済みなら何もしない
require 'xcodeproj'

project = Xcodeproj::Project.open('App.xcodeproj')
target = project.targets.find { |t| t.name == 'App' } or abort 'App ターゲットが見つかりません'
if target.source_build_phase.files_references.any? { |r| r&.path == 'ThemeBand.swift' }
  puts 'ThemeBand.swift は登録済み（何もしません）'
  exit 0
end
group = project.main_group.children.find { |g| g.respond_to?(:path) && g.path == 'App' } or abort 'App グループが見つかりません'
ref = group.files.find { |f| f.path == 'ThemeBand.swift' } || group.new_reference('ThemeBand.swift')
target.source_build_phase.add_file_reference(ref)
project.save
puts 'ThemeBand.swift を登録しました'
